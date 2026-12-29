import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const {
  mockChatRoomFindUnique,
  mockChatRoomFindMany,
  mockChatRoomCount,
  mockChatRoomMemberDelete,
  mockChatMessageCreate,
  mockRedisPublish,
  mockRedisRemoveMember,
  mockToRoomRecord,
} = vi.hoisted(() => ({
  mockChatRoomFindUnique: vi.fn(),
  mockChatRoomFindMany: vi.fn(),
  mockChatRoomCount: vi.fn(),
  mockChatRoomMemberDelete: vi.fn(),
  mockChatMessageCreate: vi.fn(),
  mockRedisPublish: vi.fn(),
  mockRedisRemoveMember: vi.fn().mockResolvedValue(1),
  mockToRoomRecord: vi.fn((r: unknown) => r),
}));

vi.mock('@repo/db', async () => {
  const { mockPrisma8, and, or, not, isUniqueViolation } = await import('../../../../test/prisma-mock.js');
  return {
    and,
    or,
    not,
    isUniqueViolation,
    prisma: mockPrisma8({
      chatRoom: {
        findUnique: mockChatRoomFindUnique,
        findMany: mockChatRoomFindMany,
        count: mockChatRoomCount,
      },
      chatRoomMember: {
        delete: mockChatRoomMemberDelete,
      },
      chatMessage: {
        create: mockChatMessageCreate,
      },
    }),
    MessageType: { SYSTEM: 'SYSTEM' },
    RoomMemberRole: { OWNER: 'OWNER', ADMIN: 'ADMIN', MEMBER: 'MEMBER' },
  };
});

vi.mock('../lib/redis.js', () => ({
  redis: {
    publish: mockRedisPublish,
    srem: mockRedisRemoveMember,
  },
}));

vi.mock('../lib/logger.js', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../controllers/@helpers.js', () => ({
  toRoomRecord: mockToRoomRecord,
}));

import { leaveRoom } from '../controllers/room/leaveRoom.js';
import { searchRooms } from '../controllers/room/searchRooms.js';

function createMockRes() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe('http-service room actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('leaveRoom', () => {
    it('throws 401 when req.user is missing even if req.body.userId is supplied', async () => {
      const req = {
        params: { id: 'room-1' },
        body: { userId: 'victim-user' },
      } as unknown as Request;
      const res = createMockRes();
      await expect(leaveRoom(req, res)).rejects.toMatchObject({ statusCode: 401 });
    });

    it('throws 404 when room does not exist', async () => {
      mockChatRoomFindUnique.mockResolvedValue(null);
      const req = {
        params: { id: 'room-1' },
        user: { id: 'user-1' },
      } as unknown as Request;
      const res = createMockRes();
      await expect(leaveRoom(req, res)).rejects.toMatchObject({ statusCode: 404 });
    });

    it('blocks Super Admin / OWNER from leaving while other members remain', async () => {
      mockChatRoomFindUnique.mockResolvedValue({
        id: 'room-1',
        creatorId: 'user-1',
        members: [
          { id: 'm1', userId: 'user-1', role: 'OWNER', user: { username: 'alice' } },
          { id: 'm2', userId: 'user-2', role: 'MEMBER', user: { username: 'bob' } },
        ],
      });

      const req = {
        params: { id: 'room-1' },
        user: { id: 'user-1' },
      } as unknown as Request;
      const res = createMockRes();

      await expect(leaveRoom(req, res)).rejects.toMatchObject({ statusCode: 400 });
      expect(mockChatRoomMemberDelete).not.toHaveBeenCalled();
    });

    it('evicts membership and notifies the room even if the user notification fails', async () => {
      const roomBefore = {
        id: 'room-1',
        creatorId: 'owner-1',
        members: [
          { id: 'm1', userId: 'owner-1', role: 'OWNER', user: { username: 'owner' } },
          { id: 'm2', userId: 'user-2', role: 'MEMBER', user: { username: 'bob', avatarUrl: null } },
        ],
      };
      const roomAfter = {
        id: 'room-1',
        creatorId: 'owner-1',
        members: [{ id: 'm1', userId: 'owner-1', role: 'OWNER', user: { username: 'owner' } }],
      };

      mockChatRoomFindUnique.mockResolvedValueOnce(roomBefore).mockResolvedValueOnce(roomAfter);
      mockChatRoomMemberDelete.mockResolvedValue({});
      mockChatMessageCreate.mockResolvedValue({});
      mockRedisPublish.mockResolvedValue(1).mockRejectedValueOnce(new Error('User notification unavailable'));

      const req = {
        params: { id: 'room-1' },
        user: { id: 'user-2' },
      } as unknown as Request;
      const res = createMockRes();

      await leaveRoom(req, res);

      expect(mockChatRoomMemberDelete).toHaveBeenCalledWith({ where: { id: 'm2' } });
      expect(mockChatMessageCreate).toHaveBeenCalledOnce();
      expect(mockRedisRemoveMember).toHaveBeenCalledWith('room:room-1:members', 'user-2');
      expect(mockRedisPublish).toHaveBeenCalledWith(
        'room:room-1',
        expect.stringContaining('"type":"room_member_removed"'),
      );
      expect(mockRedisPublish).toHaveBeenCalledWith(
        'room:room-1',
        expect.stringContaining('@bob left the room'),
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });
  });

  describe('searchRooms', () => {
    it('paginates and filters public GROUP rooms by name and topic', async () => {
      mockChatRoomFindMany.mockResolvedValue([
        { id: 'r1', name: 'Design', members: [], _count: { members: 0 } },
      ]);
      mockChatRoomCount.mockResolvedValue(15);

      const req = {
        query: { name: '  des  ', topic: 'design', page: '2', limit: '10' },
      } as unknown as Request;
      const res = createMockRes();

      await searchRooms(req, res);

      expect(mockChatRoomFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            type: 'GROUP',
            isPrivate: false,
            name: { contains: 'des', mode: 'insensitive' },
            topics: { has: 'design' },
          },
          skip: 10,
          take: 10,
        }),
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: {
          rooms: [{ id: 'r1', name: 'Design', members: [], _count: { members: 0 } }],
          hasMore: true,
          page: 2,
          total: 15,
        },
      });
    });

    it('clamps limit to 50 and page to >= 1', async () => {
      mockChatRoomFindMany.mockResolvedValue([]);
      mockChatRoomCount.mockResolvedValue(0);

      const req = {
        query: { page: '-3', limit: '999' },
      } as unknown as Request;
      const res = createMockRes();

      await searchRooms(req, res);

      expect(mockChatRoomFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            type: 'GROUP',
            isPrivate: false,
          },
          skip: 0,
          take: 50,
        }),
      );
    });
  });
});
