import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const { mockPipelinePublish, mockPipelineExec, mockPipeline, mockRedis, mockPrisma } = vi.hoisted(() => {
  const mockPipelinePublish = vi.fn();
  const mockPipelineExec = vi.fn().mockResolvedValue([]);
  const mockPipeline = {
    publish: mockPipelinePublish,
    exec: mockPipelineExec,
  };
  mockPipelinePublish.mockReturnValue(mockPipeline);

  return {
    mockPipelinePublish,
    mockPipelineExec,
    mockPipeline,
    mockRedis: {
      sadd: vi.fn().mockResolvedValue(1),
      expire: vi.fn().mockResolvedValue(1),
      del: vi.fn().mockResolvedValue(1),
      publish: vi.fn().mockResolvedValue(1),
      pipeline: vi.fn(() => mockPipeline),
    },
    mockPrisma: {
      chatRoom: {
        findUnique: vi.fn(),
        create: vi.fn(),
        delete: vi.fn(),
      },
      chatRoomMember: {
        createMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      chatMessage: {
        create: vi.fn().mockResolvedValue({}),
        createMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      user: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
      },
    },
  };
});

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

import { addRoomMembers } from '../controllers/room/addRoomMembers.js';
import { createGroupRoom } from '../controllers/room/createGroupRoom.js';
import { deleteRoom } from '../controllers/room/deleteRoom.js';

function createMockRes() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe('Phase 5: Redis pipelining & batch system messages in api', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedis.pipeline.mockReturnValue(mockPipeline);
    mockPipelinePublish.mockReturnValue(mockPipeline);
  });

  it('addRoomMembers batches system messages with createMany and pipelines Redis publishes', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    mockPrisma.chatRoom.findUnique
      .mockResolvedValueOnce({
        id: 'room-1',
        type: 'GROUP',
        creatorId: 'owner-1',
        members: [{ userId: 'owner-1', role: 'OWNER' }],
      })
      .mockResolvedValueOnce({
        id: 'room-1',
        type: 'GROUP',
        name: 'Team',
        description: null,
        avatarUrl: null,
        isPrivate: false,
        topics: [],
        creatorId: 'owner-1',
        createdAt: now,
        updatedAt: now,
        creator: null,
        members: [],
      });

    mockPrisma.user.findMany.mockResolvedValueOnce([
      { id: 'u-2', username: 'bob', name: 'Bob', avatarUrl: null },
      { id: 'u-3', username: 'carol', name: 'Carol', avatarUrl: null },
    ]);

    const res = createMockRes();
    await addRoomMembers(
      {
        user: { id: 'owner-1' },
        params: { id: 'room-1' },
        body: { usernames: ['bob', 'carol'] },
      } as unknown as Request,
      res,
    );

    expect(mockPrisma.chatMessage.createMany).toHaveBeenCalledOnce();
    expect(mockPrisma.chatMessage.create).not.toHaveBeenCalled();
    expect(mockRedis.pipeline).toHaveBeenCalledOnce();
    // 2 users * 3 events + 1 room_updated = 7 pipelined publishes
    expect(mockPipelinePublish).toHaveBeenCalledTimes(7);
    expect(mockPipelineExec).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('createGroupRoom pipelines room_joined publishes', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    mockPrisma.user.findMany.mockResolvedValueOnce([{ id: 'u-2' }]);
    mockPrisma.chatRoom.create.mockResolvedValueOnce({
      id: 'grp-1',
      type: 'GROUP',
      name: 'Design',
      description: null,
      avatarUrl: null,
      isPrivate: false,
      topics: [],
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
        body: { name: 'Design', memberUsernames: ['bob'] },
      } as unknown as Request,
      res,
    );

    expect(mockRedis.pipeline).toHaveBeenCalledOnce();
    expect(mockPipelinePublish).toHaveBeenCalledTimes(2);
    expect(mockPipelineExec).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('deleteRoom pipelines room_deleted publishes', async () => {
    mockPrisma.chatRoom.findUnique.mockResolvedValueOnce({
      id: 'grp-1',
      name: 'Design',
      creatorId: 'u-1',
      members: [
        { userId: 'u-1', role: 'OWNER' },
        { userId: 'u-2', role: 'MEMBER' },
      ],
    });
    mockPrisma.chatRoom.delete.mockResolvedValueOnce({});

    const res = createMockRes();
    await deleteRoom({ user: { id: 'u-1' }, params: { id: 'grp-1' } } as unknown as Request, res);

    expect(mockRedis.pipeline).toHaveBeenCalledOnce();
    expect(mockPipelinePublish).toHaveBeenCalledTimes(3);
    expect(mockPipelineExec).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
