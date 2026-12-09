import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

const { mockGetAccessTokenCookie, mockVerifyAccessToken } = vi.hoisted(() => ({
  mockGetAccessTokenCookie: vi.fn(),
  mockVerifyAccessToken: vi.fn(),
}));

vi.mock('../lib/auth.js', () => ({
  auth: {
    getAccessTokenCookie: mockGetAccessTokenCookie,
    verifyAccessToken: mockVerifyAccessToken,
  },
  AuthService: {
    parseCookies: (header: string | undefined) => {
      if (!header) return {};
      return Object.fromEntries(
        header.split(';').map((part) => {
          const [k, ...rest] = part.trim().split('=');
          return [k, rest.join('=')];
        }),
      );
    },
  },
}));

import { authenticateRequest } from '../middleware/authenticateRequest.js';

function createMockRes() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe('authenticateRequest middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('skips auth for OPTIONS preflight requests', async () => {
    const req = { method: 'OPTIONS', headers: {} } as Request;
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await authenticateRequest(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('returns 401 when no access token cookie is present', async () => {
    mockGetAccessTokenCookie.mockReturnValue(null);
    const req = { method: 'GET', headers: {} } as Request;
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await authenticateRequest(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, code: 'UNAUTHORIZED' }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when token verification fails or user id is missing', async () => {
    mockGetAccessTokenCookie.mockReturnValue({ cookieName: 'accessToken', accessToken: 'bad' });
    mockVerifyAccessToken.mockResolvedValue(null);

    const req = { method: 'GET', headers: { cookie: 'accessToken=bad' } } as Request;
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await authenticateRequest(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('attaches req.auth and req.user and calls next on valid token', async () => {
    mockGetAccessTokenCookie.mockReturnValue({ cookieName: 'accessToken', accessToken: 'good-jwt' });
    mockVerifyAccessToken.mockResolvedValue({
      sub: 'user-123',
      username: 'alice',
      email: 'alice@example.com',
      iat: 1000,
      exp: 2000,
    });

    const req = { method: 'GET', headers: { cookie: 'accessToken=good-jwt' } } as Request;
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    await authenticateRequest(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(req.user).toEqual({
      id: 'user-123',
      username: 'alice',
      email: 'alice@example.com',
    });
    expect(req.auth?.cookieName).toBe('accessToken');
    expect(req.auth?.accessToken).toBe('good-jwt');
  });
});
