import type { Request, Response } from 'express';
import { createProxyMiddleware, fixRequestBody } from 'http-proxy-middleware';
import type { ClientRequest, IncomingMessage, ServerResponse } from 'http';
import type { Socket } from 'node:net';

import { env } from '../lib/env.js';
import { roundRobin, type TargetPicker } from './roundRobin.js';
import { logger } from '../lib/logger.js';

type ServiceProxyOptions = {
  urls: string[];
  picker?: TargetPicker;
  targetPath?: string;
  internalSecret?: string;
  ws?: boolean;
};

export function createServiceProxy({
  urls,
  picker,
  targetPath,
  internalSecret,
  ws,
}: ServiceProxyOptions) {
  const pickTarget = picker ?? roundRobin(urls);
  const selectedTargets = new WeakMap<object, string>();

  return createProxyMiddleware({
    changeOrigin: true,
    ws: Boolean(ws),
    // Give the proxy time to report upstream failures before closing the client socket.
    ...(ws ? {} : { proxyTimeout: 12_000, timeout: 15_000 }),

    router: (req: unknown) => {
      const target = pickTarget();
      if (req && typeof req === 'object') {
        selectedTargets.set(req, target);
      }
      return target;
    },

    pathRewrite: (_path: string, req: unknown) => {
      const r = req as Request;
      return targetPath ?? r.originalUrl ?? r.url;
    },

    on: {
      proxyReq(proxyReq: ClientRequest, req: unknown) {
        const r = req as Request;

        if (r.requestId) {
          proxyReq.setHeader('x-request-id', r.requestId);
        }

        if (internalSecret) {
          proxyReq.setHeader('x-gateway-secret', internalSecret);
        }

        if (r.user?.id) {
          proxyReq.setHeader('x-user-id', r.user.id);
        }
        if (r.user?.username) {
          proxyReq.setHeader('x-user-username', r.user.username);
        }
        if (r.user?.email) {
          proxyReq.setHeader('x-user-email', r.user.email);
        }

        // Restream body if parsed by upstream middleware
        if (r.body && Object.keys(r.body as object).length > 0) {
          fixRequestBody(proxyReq, r);
        }
      },

      proxyReqWs(proxyReq: ClientRequest, req: IncomingMessage) {
        const r = req as Partial<Request>;

        if (r.requestId) {
          proxyReq.setHeader('x-request-id', r.requestId);
        }

        if (internalSecret) {
          proxyReq.setHeader('x-gateway-secret', internalSecret);
        }
      },

      proxyRes(proxyRes: IncomingMessage, req: unknown, res: unknown) {
        const r = req as Request;
        const response = res as Response;

        if (r.requestId) {
          response.setHeader('x-request-id', r.requestId);
        }

        // Strip downstream microservice CORS headers so api-gateway CORS configuration governs
        delete proxyRes.headers['access-control-allow-origin'];
        delete proxyRes.headers['access-control-allow-credentials'];
        delete proxyRes.headers['access-control-allow-methods'];
        delete proxyRes.headers['access-control-allow-headers'];
      },

      error(err: Error, req: IncomingMessage, res: ServerResponse | Socket) {
        const r = req as Request;
        const failedTarget = req && typeof req === 'object' ? selectedTargets.get(req) : undefined;
        if (failedTarget) {
          pickTarget.markUnhealthy(failedTarget);
        }

        logger.error(
          {
            url: r?.originalUrl,
            method: r?.method,
            target: failedTarget,
            err,
          },
          'Proxy forwarding error',
        );

        if (res.destroyed || res.writableEnded) return;
        if (!('writeHead' in res) || res.headersSent) {
          res.destroy();
          return;
        }

        res.writeHead(503, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify({
          success: false,
          code: 'API_UNAVAILABLE',
          error: 'OpenSpace is temporarily unavailable. Please try again.',
        }));
      },
    },

    logLevel: env.NODE_ENV === 'production' ? 'warn' : 'debug',
  });
}

