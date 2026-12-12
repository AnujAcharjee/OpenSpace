import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../lib/env.js', () => ({
  env: {
    GATEWAY_INTERNAL_SECRET: 'super-secret-gateway-key',
  },
}));

import { requireGatewaySecret } from '../middleware/requireGatewaySecret.js';

function createMockRes() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe('requireGatewaySecret middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when header is missing', () => {
    const req = { get: vi.fn().mockReturnValue(undefined) } as unknown as Request;
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    requireGatewaySecret(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: 'Unauthorized' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when header does not match expected secret', () => {
    const req = { get: vi.fn().mockReturnValue('wrong-secret') } as unknown as Request;
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    requireGatewaySecret(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next when header matches expected secret (ignoring whitespace)', () => {
    const req = { get: vi.fn().mockReturnValue('  super-secret-gateway-key  ') } as unknown as Request;
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    requireGatewaySecret(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });
});
