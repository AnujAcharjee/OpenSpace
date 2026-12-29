import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { roomJoinedPayloadSchema, roomUpdatedPayloadSchema } from '@repo/validation';

const { mockPrisma, mockRedis } = vi.hoisted(() => ({
  mockPrisma: {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    chatRoom: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    chatMessage: {
      create: vi.fn(),
    },
  },
  mockRedis: {
    sadd: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    publish: vi.fn().mockResolvedValue(1),
  },
}));

vi.mock('@repo/db', async () => {
  const { mockPrisma8, and, or, not, isUniqueViolation } = await import('../../../../test/prisma-mock.js');
  return {
    and,
    or,
    not,
    isUniqueViolation,
    prisma: mockPrisma8(mockPrisma),
    Prisma: {
      PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {
        code: string;
        constructor(message: string, { code }: { code: string }) {
          super(message);
          this.code = code;
        }
      },
    },
    RoomMemberRole: { OWNER: 'OWNER', ADMIN: 'ADMIN', MEMBER: 'MEMBER' },
    MessageType: { TEXT: 'TEXT', SYSTEM: 'SYSTEM' },
  };
});

vi.mock('../lib/redis.js', () => ({
  redis: mockRedis,
}));

import { hydrateUser } from '../controllers/user/hydrateUser.js';
import { createGroupRoom } from '../controllers/room/createGroupRoom.js';
import { editRoom } from '../controllers/room/editRoom.js';
import { getRoom } from '../controllers/room/getRoom.js';

function createMockRes() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe('Phase 2: room privacy, topics, and capped hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hydrateUser caps member previews at 50 and populates memberCount from _count', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    mockPrisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      email: 'alice@example.com',
      username: 'alice',
      name: 'Alice',
      bio: null,
      avatarUrl: null,
      lastLogin: null,
      createdAt: now,
      updatedAt: now,
      memberships: [
        {
          chatRoom: {
            id: 'room-public',
            type: 'GROUP',
            name: 'world chat',
            description: null,
            avatarUrl: null,
            isPrivate: false,
            topics: ['general'],
            creatorId: 'u-1',
            createdAt: now,
            updatedAt: now,
            creator: null,
            _count: { members: 420 },
            members: [],
            messages: [
              {
                id: 'message-1',
                type: 'TEXT',
                userId: 'u-1',
                roomId: 'room-public',
                text: 'See you at dinner',
                isDeleted: false,
                createdAt: now,
                updatedAt: now,
                user: { username: 'alice' },
              },
            ],
          },
        },
      ],
    });

    const res = createMockRes();
    await hydrateUser({ user: { id: 'u-1' } } as unknown as Request, res);

    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          memberships: expect.objectContaining({
            include: expect.objectContaining({
              chatRoom: expect.objectContaining({
                include: expect.objectContaining({
                  _count: { select: { members: true } },
                  members: expect.objectContaining({ take: 50 }),
                  messages: expect.objectContaining({
                    take: 1,
                    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    );

    const payload = (res.json as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(payload.data.rooms[0].memberCount).toBe(420);
    expect(payload.data.rooms[0].isPrivate).toBe(false);
    expect(payload.data.rooms[0].topics).toEqual(['general']);
    expect(payload.data.rooms[0].lastMessage).toMatchObject({
      id: 'message-1',
      roomId: 'room-public',
      sender: 'u-1',
      senderUsername: 'alice',
      text: 'See you at dinner',
      createdAt: now.toISOString(),
    });
  });

  it('createGroupRoom persists isPrivate and deduplicated topics', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    mockPrisma.chatRoom.create.mockResolvedValueOnce({
      id: 'r-new',
      type: 'GROUP',
      name: 'AI Lab',
      description: null,
      avatarUrl: null,
      isPrivate: true,
      topics: ['AI', 'Tech'],
      creatorId: 'u-1',
      createdAt: now,
      updatedAt: now,
      creator: null,
      members: [],
    });
    mockPrisma.user.findUnique.mockResolvedValueOnce({ id: 'u-1', username: 'alice' });

    const res = createMockRes();
    await createGroupRoom(
      {
        user: { id: 'u-1' },
        body: { name: 'AI Lab', isPrivate: true, topics: [' AI ', 'Tech', 'AI'] },
      } as unknown as Request,
      res,
    );

    expect(mockPrisma.chatRoom.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isPrivate: true,
          topics: ['AI', 'Tech'],
        }),
      }),
    );
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('editRoom updates isPrivate and topics for channel admins', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    mockPrisma.chatRoom.findUnique.mockResolvedValueOnce({
      id: 'r-1',
      creatorId: 'u-1',
      members: [{ userId: 'u-1', role: 'OWNER' }],
    });
    mockPrisma.chatRoom.update.mockResolvedValueOnce({
      id: 'r-1',
      type: 'GROUP',
      name: 'AI Lab',
      description: null,
      avatarUrl: null,
      isPrivate: false,
      topics: ['AI'],
      creatorId: 'u-1',
      createdAt: now,
      updatedAt: now,
      creator: null,
      members: [],
    });

    const res = createMockRes();
    await editRoom(
      {
        user: { id: 'u-1' },
        params: { id: 'r-1' },
        body: { isPrivate: false, topics: ['AI'] },
      } as unknown as Request,
      res,
    );

    expect(mockPrisma.chatRoom.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isPrivate: false,
          topics: ['AI'],
        }),
      }),
    );
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('getRoom allows authenticated preview of public GROUP rooms and blocks DIRECT non-members', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    mockPrisma.chatRoom.findUnique.mockResolvedValueOnce({
      id: 'r-pub',
      type: 'GROUP',
      name: 'Public',
      description: null,
      avatarUrl: null,
      isPrivate: false,
      topics: ['General'],
      creatorId: 'owner-1',
      createdAt: now,
      updatedAt: now,
      creator: null,
      members: [],
    });

    const resPublic = createMockRes();
    await getRoom({ user: { id: 'visitor-1' }, params: { id: 'r-pub' } } as unknown as Request, resPublic);
    expect(resPublic.status).toHaveBeenCalledWith(200);

    mockPrisma.chatRoom.findUnique.mockResolvedValueOnce({
      id: 'r-dm',
      type: 'DIRECT',
      name: null,
      description: null,
      avatarUrl: null,
      isPrivate: false,
      topics: [],
      creatorId: null,
      createdAt: now,
      updatedAt: now,
      creator: null,
      members: [{ id: 'm1', roomId: 'r-dm', userId: 'u-a', role: 'MEMBER', createdAt: now, user: null }],
    });

    await expect(
      getRoom({ user: { id: 'outsider-1' }, params: { id: 'r-dm' } } as unknown as Request, createMockRes()),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('keeps creator and member emails out of room responses and live room payloads', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const roomId = 'a0000000-0000-4000-8000-000000000001';
    const owner = {
      id: 'b0000000-0000-4000-8000-000000000001',
      username: 'owner',
      email: 'owner@example.test',
      createdAt: now,
      updatedAt: now,
    };
    mockPrisma.chatRoom.findUnique.mockResolvedValueOnce({
      id: roomId,
      type: 'GROUP',
      isPrivate: false,
      creatorId: owner.id,
      creator: owner,
      members: [
        {
          id: 'c0000000-0000-4000-8000-000000000001',
          roomId,
          userId: owner.id,
          role: 'OWNER',
          createdAt: now,
          user: owner,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });

    const response = createMockRes();
    await getRoom({ user: { id: 'visitor' }, params: { id: roomId } } as unknown as Request, response);
    const { room } = vi.mocked(response.json).mock.calls[0]![0].data;
    expect(room.creator.username).toBe(owner.username);
    expect(room.creator).not.toHaveProperty('email');
    expect(room.members[0].user).not.toHaveProperty('email');

    // Messages from an API node still running the previous version may carry email fields.
    const legacyRoom = {
      ...room,
      creator: { ...room.creator, email: owner.email },
      members: [{ ...room.members[0], user: { ...room.members[0].user, email: owner.email } }],
    };
    expect(roomJoinedPayloadSchema.parse({ room: legacyRoom }).room).toEqual(room);
    expect(roomUpdatedPayloadSchema.parse({ room: legacyRoom }).room).toEqual(room);
  });
});
