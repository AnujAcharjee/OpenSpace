import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

const { mockIncr, mockPexpire, mockPttl } = vi.hoisted(() => ({
  mockIncr: vi.fn(),
  mockPexpire: vi.fn(),
  mockPttl: vi.fn(),
}));

vi.mock('../lib/redis.js', () => ({
  redis: {
    incr: mockIncr,
    pexpire: mockPexpire,
    pttl: mockPttl,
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

describe('rateLimit middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows request within limit, sets expiry on first hit, and sets rate limit headers', async () => {
    mockIncr.mockResolvedValue(1);
    mockPttl.mockResolvedValue(60_000);

    const middleware = rateLimit({ windowMs: 60_000, max: 10 });
    const req = { ip: '127.0.0.1' } as Request;
    const { res, headers } = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(req, res, next);

    expect(mockIncr).toHaveBeenCalledWith('rate-limit:api-gateway:127.0.0.1');
    expect(mockPexpire).toHaveBeenCalledWith('rate-limit:api-gateway:127.0.0.1', 60_000);
    expect(headers['x-ratelimit-limit']).toBe('10');
    expect(headers['x-ratelimit-remaining']).toBe('9');
    expect(next).toHaveBeenCalledOnce();
  });

  it('returns 429 when request count exceeds max', async () => {
    mockIncr.mockResolvedValue(11);
    mockPttl.mockResolvedValue(30_000);

    const middleware = rateLimit({ windowMs: 60_000, max: 10, key: () => 'user-1' });
    const req = {} as Request;
    const { res, headers } = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(req, res, next);

    expect(mockPexpire).not.toHaveBeenCalled();
    expect(headers['x-ratelimit-remaining']).toBe('0');
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: 'Too many requests' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 503 if Redis throws an error', async () => {
    mockIncr.mockRejectedValue(new Error('Redis connection lost'));

    const middleware = rateLimit({ windowMs: 60_000, max: 10 });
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
});
