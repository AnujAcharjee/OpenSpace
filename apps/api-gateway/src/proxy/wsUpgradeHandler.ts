 import crypto from 'crypto';
import type { IncomingMessage } from 'http';
import type { Socket } from 'net';
import type { Request } from 'express';
import { checkRateLimit, type RateLimitCheckResult } from '../middleware/rateLimit.js';
import { logger } from '../lib/logger.js';

type WsUpgradeHandlerOptions = {
  allowedOrigins: string[];
  wsProxy: {
    upgrade: (req: IncomingMessage, socket: Socket, head: Buffer) => void;
  };
  rateLimiter?: (identity: string, windowMs: number, max: number) => Promise<RateLimitCheckResult>;
  windowMs?: number;
  max?: number;
};

function rejectUpgrade(socket: Socket, statusCode: number, reason: string) {
  socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function getClientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function createWsUpgradeHandler({
  allowedOrigins,
  wsProxy,
  rateLimiter = checkRateLimit,
  windowMs = 60_000,
  max = 300,
}: WsUpgradeHandlerOptions) {
  return async (req: IncomingMessage, socket: Socket, head: Buffer) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;

    if (pathname !== '/ws' && !pathname.startsWith('/ws/')) {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    const origin = req.headers.origin;
    if (
      origin &&
      allowedOrigins.length > 0 &&
      !allowedOrigins.includes('*') &&
      !allowedOrigins.includes(origin)
    ) {
      logger.warn({ origin, pathname }, 'Rejected WS upgrade from disallowed Origin');
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const headerRequestId = req.headers['x-request-id'];
    const requestId =
      typeof headerRequestId === 'string' && headerRequestId.trim()
        ? headerRequestId.trim()
        : crypto.randomUUID();
    (req as Partial<Request>).requestId = requestId;

    const clientIp = getClientIp(req);
    const rateResult = await rateLimiter(`ws:${clientIp}`, windowMs, max);

    if (rateResult.statusCode === 503) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    if (!rateResult.allowed) {
      logger.warn({ clientIp, pathname }, 'Rate limited WS upgrade');
      rejectUpgrade(socket, 429, 'Too Many Requests');
      return;
    }

    wsProxy.upgrade(req, socket, head);
  };
}
