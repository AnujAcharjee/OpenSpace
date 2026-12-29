import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const { mockRedisSet, mockUserFindUnique } = vi.hoisted(() => ({
  mockRedisSet: vi.fn(),
  mockUserFindUnique: vi.fn(),
}));

vi.mock('../lib/redis.js', () => ({
  redis: {
    set: mockRedisSet,
  },
}));

vi.mock('@repo/db', async () => {
  const { mockPrisma8, and, or, not, isUniqueViolation } = await import('../../../../test/prisma-mock.js');
  return {
    and,
    or,
    not,
    isUniqueViolation,
    prisma: mockPrisma8({
      user: {
        findUnique: mockUserFindUnique,
      },
    }),
  };
});

import { issueTicket } from '../controllers/user/issueTicket.js';

function createMockRes() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe('issueTicket controller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated requests lacking req.user.id (401)', async () => {
    const req = {
      body: { id: 'victim-id', username: 'victim', email: 'victim@example.com' },
    } as Request;
    const res = createMockRes();

    await expect(issueTicket(req, res)).rejects.toMatchObject({ statusCode: 401 });
    expect(mockRedisSet).not.toHaveBeenCalled();
  });

  it('mints ws-ticket strictly from req.user and ignores spoofed req.body', async () => {
    mockRedisSet.mockResolvedValue('OK');

    const req = {
      user: { id: 'user-1', username: 'alice', email: 'alice@example.com' },
      body: { id: 'victim-id', username: 'victim', email: 'victim@evil.com' },
    } as unknown as Request;
    const res = createMockRes();

    await issueTicket(req, res);

    expect(mockRedisSet).toHaveBeenCalledOnce();
    const [key, value, exFlag, ttl] = mockRedisSet.mock.calls[0]!;
    expect(key).toMatch(/^ws-ticket:[0-9a-f-]{36}$/);
    expect(JSON.parse(value)).toEqual({
      id: 'user-1',
      username: 'alice',
      email: 'alice@example.com',
    });
    expect(exFlag).toBe('EX');
    expect(ttl).toBe(30);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      ticket: key.replace('ws-ticket:', ''),
    });
  });

  it('hydrates missing username/email from DB using req.user.id', async () => {
    mockUserFindUnique.mockResolvedValue({
      id: 'user-1',
      username: 'alice',
      email: 'alice@example.com',
    });
    mockRedisSet.mockResolvedValue('OK');

    const req = {
      user: { id: 'user-1' },
      body: {},
    } as unknown as Request;
    const res = createMockRes();

    await issueTicket(req, res);

    expect(mockUserFindUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { id: true, username: true, email: true },
    });
    const [, value] = mockRedisSet.mock.calls[0]!;
    expect(JSON.parse(value)).toEqual({
      id: 'user-1',
      username: 'alice',
      email: 'alice@example.com',
    });
  });

  it('throws 404 when req.user lacks claims and DB user does not exist', async () => {
    mockUserFindUnique.mockResolvedValue(null);

    const req = {
      user: { id: 'missing-user' },
      body: {},
    } as unknown as Request;
    const res = createMockRes();

    await expect(issueTicket(req, res)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockRedisSet).not.toHaveBeenCalled();
  });
});
