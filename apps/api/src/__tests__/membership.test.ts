import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const { mockRedis, mockPrisma } = vi.hoisted(() => ({
  mockRedis: {
    sismember: vi.fn(),
  },
  mockPrisma: {
    chatRoomMember: {
      findUnique: vi.fn(),
    },
    chatMessage: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock('../lib/redis.js', () => ({
  redis: mockRedis,
}));

vi.mock('@repo/db', async () => {
  const { mockPrisma8, and, or, not, isUniqueViolation } = await import('../../../../test/prisma-mock.js');
  return {
    and,
    or,
    not,
    isUniqueViolation,
    prisma: mockPrisma8(mockPrisma),
    MessageType: {
      TEXT: 'TEXT',
      IMAGE: 'IMAGE',
      FILE: 'FILE',
      SYSTEM: 'SYSTEM',
    },
  };
});

vi.mock('../lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}));

import { isUserInRoom } from '../controllers/@helpers.js';
import { getRoomMessages } from '../controllers/chat/getRoomMessages.js';

describe('API Service - Membership & Message Visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires a current database membership even if Redis still contains the user', async () => {
    mockRedis.sismember.mockResolvedValueOnce(1);
    mockPrisma.chatRoomMember.findUnique.mockResolvedValueOnce(null);

    expect(await isUserInRoom('room-1', 'user-1')).toBe(false);
    expect(mockRedis.sismember).not.toHaveBeenCalled();
    expect(mockPrisma.chatRoomMember.findUnique).toHaveBeenCalledWith({
      where: { roomId_userId: { roomId: 'room-1', userId: 'user-1' } },
      select: { id: true },
    });
  });

  describe('getRoomMessages Controller', () => {
    function createMockRes() {
      const res: Partial<Response> = {};
      res.status = vi.fn().mockReturnValue(res);
      res.json = vi.fn().mockReturnValue(res);
      return res as Response & { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };
    }

    it('should return 401 if req.user is missing', async () => {
      const req = {
        params: { roomId: 'room-1' },
        query: {},
      } as unknown as Request;

      const res = createMockRes();

      await getRoomMessages(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
    });

    it('should return 403 if requester is not a member of the room', async () => {
      mockPrisma.chatRoomMember.findUnique.mockResolvedValueOnce(null);

      const req = {
        params: { roomId: 'room-1' },
        query: {},
        user: { id: 'stranger-user' },
      } as unknown as Request;

      const res = createMockRes();

      await getRoomMessages(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Only room members can view room messages',
        }),
      );
    });

    it('should return 200 with messages if requester is a verified member', async () => {
      mockPrisma.chatRoomMember.findUnique.mockResolvedValueOnce({ id: 'member-1' });
      mockPrisma.chatMessage.findMany.mockResolvedValueOnce([
        {
          id: 'msg-1',
          roomId: 'room-1',
          userId: 'user-1',
          type: 'TEXT',
          text: 'Welcome to the room!',
          createdAt: new Date(),
          updatedAt: new Date(),
          isDeleted: false,
          user: { username: 'alice', avatarUrl: null },
        },
      ]);

      const req = {
        params: { roomId: 'room-1' },
        query: {},
        user: { id: 'user-1' },
      } as unknown as Request;

      const res = createMockRes();

      await getRoomMessages(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            messages: expect.arrayContaining([
              expect.objectContaining({
                id: 'msg-1',
                text: 'Welcome to the room!',
                senderUsername: 'alice',
              }),
            ]),
          }),
        }),
      );
    });
  });
});
