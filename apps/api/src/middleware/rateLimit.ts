import type { NextFunction, Request, Response } from 'express';
import { redis } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

import { checkRateLimit as checkRedisRateLimit } from '@repo/redis';

type RateLimitOptions = {
  windowMs: number;
  max: number;
  bucket?: string;
  failOpen?: boolean;
  key?: (req: Request) => string;
};

const checkRateLimit = (
  identity: string,
  windowMs: number,
  max: number,
  options: { bucket: string; failOpen: boolean },
) =>
  checkRedisRateLimit(redis, identity, windowMs, max, {
    ...options,
    onError: (error) => logger.error({ error }, 'Redis rate limit check failed'),
  });

export function rateLimit({ windowMs, max, bucket = 'default', failOpen = true, key }: RateLimitOptions) {
  const keyFn = key ?? ((req) => req.ip || 'unknown');

  return async (req: Request, res: Response, next: NextFunction) => {
    const identity = keyFn(req) || 'unknown';
    const result = await checkRateLimit(identity, windowMs, max, { bucket, failOpen });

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
