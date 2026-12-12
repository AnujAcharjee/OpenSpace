import type { NextFunction, Request, Response } from 'express';
import { redis } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

type RateLimitOptions = {
  windowMs: number;
  max: number;
  key?: (req: Request) => string;
};

export type RateLimitCheckResult = {
  allowed: boolean;
  statusCode: 200 | 429 | 503;
  limit: number;
  remaining: number;
  resetUnixSeconds: number;
};

export async function checkRateLimit(
  identity: string,
  windowMs: number,
  max: number,
): Promise<RateLimitCheckResult> {
  const now = Date.now();
  const redisKey = `rate-limit:api-gateway:${identity || 'unknown'}`;

  try {
    const count = await redis.incr(redisKey);

    if (count === 1) {
      await redis.pexpire(redisKey, windowMs);
    }

    const ttl = await redis.pttl(redisKey);
    const resetAt = now + (ttl > 0 ? ttl : windowMs);
    const remaining = Math.max(0, max - count);

    return {
      allowed: count <= max,
      statusCode: count <= max ? 200 : 429,
      limit: max,
      remaining,
      resetUnixSeconds: Math.ceil(resetAt / 1000),
    };
  } catch (error) {
    logger.error({ error, key: redisKey }, 'Redis rate limit check failed');
    return {
      allowed: false,
      statusCode: 503,
      limit: max,
      remaining: 0,
      resetUnixSeconds: Math.ceil((now + windowMs) / 1000),
    };
  }
}

export function rateLimit({ windowMs, max, key }: RateLimitOptions) {
  const keyFn = key ?? ((req) => req.ip || 'unknown');

  return async (req: Request, res: Response, next: NextFunction) => {
    const identity = keyFn(req) || 'unknown';
    const result = await checkRateLimit(identity, windowMs, max);

    res.setHeader('x-ratelimit-limit', String(result.limit));
    res.setHeader('x-ratelimit-remaining', String(result.remaining));
    res.setHeader('x-ratelimit-reset', String(result.resetUnixSeconds));

    if (result.statusCode === 503) {
      return res.status(503).json({ success: false, error: 'Rate limit service unavailable' });
    }

    if (!result.allowed) {
      return res.status(429).json({ success: false, error: 'Too many requests' });
    }

    return next();
  };
}
