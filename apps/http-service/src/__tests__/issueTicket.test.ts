import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const { mockRedisSet } = vi.hoisted(() => ({
  mockRedisSet: vi.fn(),
}));

vi.mock('../lib/redis.js', () => ({
  redis: {
    set: mockRedisSet,
  },
}));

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

  it('stores ws-ticket in Redis with 30s TTL and returns ticket UUID', async () => {
    mockRedisSet.mockResolvedValue('OK');

    const req = {
      body: { id: 'user-1', username: 'alice', email: 'alice@example.com' },
    } as Request;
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
});
