import type { NextFunction, Request, Response } from 'express';
import { redis } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return { count, ttl }
`;

type RateLimitOptions = {
  windowMs: number;
  max: number;
  bucket?: string;
  failOpen?: boolean;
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
  options?: { bucket?: string; failOpen?: boolean },
): Promise<RateLimitCheckResult> {
  const now = Date.now();
  const bucket = options?.bucket ?? 'default';
  const failOpen = options?.failOpen ?? true;
  const redisKey = `rate-limit:api-gateway:${bucket}:${identity || 'unknown'}`;

  try {
    const raw = (await redis.eval(RATE_LIMIT_LUA, 1, redisKey, String(windowMs))) as [
      number | string,
      number | string,
    ];
    const count = Number(raw[0]);
    const ttl = Number(raw[1]);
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
    logger.error({ error, key: redisKey, failOpen }, 'Redis rate limit check failed');
    if (failOpen) {
      return {
        allowed: true,
        statusCode: 200,
        limit: max,
        remaining: max,
        resetUnixSeconds: Math.ceil((now + windowMs) / 1000),
      };
    }

    return {
      allowed: false,
      statusCode: 503,
      limit: max,
      remaining: 0,
      resetUnixSeconds: Math.ceil((now + windowMs) / 1000),
    };
  }
}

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
