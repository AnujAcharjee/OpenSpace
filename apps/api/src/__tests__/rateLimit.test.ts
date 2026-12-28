import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

const { mockEval } = vi.hoisted(() => ({
  mockEval: vi.fn(),
}));

vi.mock('../lib/redis.js', () => ({
  redis: {
    eval: mockEval,
  },
}));

vi.mock('../lib/logger.js', () => ({
  logger: {
    error: vi.fn(),
  },
}));

import { rateLimit } from '../middleware/rateLimit.js';

function createMockRes() {
  const headers: Record<string, string> = {};
  const res: Partial<Response> = {
    setHeader: vi.fn((k: string, v: string) => {
      headers[k] = v;
      return res as Response;
    }),
  };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return { res: res as Response, headers };
}

describe('rateLimit middleware (atomic Lua + route buckets)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows request within limit using atomic Lua script and route bucket key', async () => {
    mockEval.mockResolvedValue([1, 60_000]);

    const middleware = rateLimit({ windowMs: 60_000, max: 10, bucket: 'chat' });
    const req = { ip: '127.0.0.1' } as Request;
    const { res, headers } = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(req, res, next);

    expect(mockEval).toHaveBeenCalledWith(
      expect.stringContaining('INCR'),
      1,
      'rate-limit:api-gateway:chat:127.0.0.1',
      '60000',
    );
    expect(headers['x-ratelimit-limit']).toBe('10');
    expect(headers['x-ratelimit-remaining']).toBe('9');
    expect(next).toHaveBeenCalledOnce();
  });

  it('returns 429 when request count exceeds max', async () => {
    mockEval.mockResolvedValue([11, 30_000]);

    const middleware = rateLimit({ windowMs: 60_000, max: 10, bucket: 'auth', key: () => 'user-1' });
    const req = {} as Request;
    const { res, headers } = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(req, res, next);

    expect(headers['x-ratelimit-remaining']).toBe('0');
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: 'Too many requests' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 503 on Redis error when failOpen is false', async () => {
    mockEval.mockRejectedValue(new Error('Redis connection lost'));

    const middleware = rateLimit({ windowMs: 60_000, max: 10, bucket: 'auth', failOpen: false });
    const req = { ip: '10.0.0.1' } as Request;
    const { res } = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: 'Rate limit service unavailable',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('fails open on Redis error when failOpen is true (default)', async () => {
    mockEval.mockRejectedValue(new Error('Redis blip'));

    const middleware = rateLimit({ windowMs: 60_000, max: 10, bucket: 'chat' });
    const req = { ip: '10.0.0.1' } as Request;
    const { res } = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(req, res, next);

    expect(res.status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });
});
