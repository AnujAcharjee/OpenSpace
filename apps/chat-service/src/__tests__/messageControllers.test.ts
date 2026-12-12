import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const {
  mockIsUserInRoom,
  mockToChatMessageRecord,
  mockChatMessageFindUnique,
  mockChatMessageCreate,
  mockChatMessageUpdate,
  mockChatRoomMemberFindFirst,
  mockRedisPublish,
  mockRedisPipeline,
  mockPipelineXadd,
  mockPipelinePublish,
  mockPipelineExec,
} = vi.hoisted(() => {
  const mockPipelineExec = vi.fn();
  const mockPipelinePublish = vi.fn();
  const mockPipelineXadd = vi.fn();
  const pipelineObj = {
    xadd: mockPipelineXadd,
    publish: mockPipelinePublish,
    exec: mockPipelineExec,
  };
  mockPipelineXadd.mockReturnValue(pipelineObj);
  mockPipelinePublish.mockReturnValue(pipelineObj);

  return {
    mockIsUserInRoom: vi.fn(),
    mockToChatMessageRecord: vi.fn(),
    mockChatMessageFindUnique: vi.fn(),
    mockChatMessageCreate: vi.fn(),
    mockChatMessageUpdate: vi.fn(),
    mockChatRoomMemberFindFirst: vi.fn(),
    mockRedisPublish: vi.fn(),
    mockRedisPipeline: vi.fn(() => pipelineObj),
    mockPipelineXadd,
    mockPipelinePublish,
    mockPipelineExec,
  };
});

vi.mock('@repo/db', () => ({
  prisma: {
    chatMessage: {
      findUnique: mockChatMessageFindUnique,
      create: mockChatMessageCreate,
      update: mockChatMessageUpdate,
    },
    chatRoomMember: {
      findFirst: mockChatRoomMemberFindFirst,
    },
  },
  MessageType: { TEXT: 'TEXT', IMAGE: 'IMAGE', FILE: 'FILE', SYSTEM: 'SYSTEM' },
}));

vi.mock('../controllers/@helpers.js', () => ({
  isUserInRoom: mockIsUserInRoom,
  toChatMessageRecord: mockToChatMessageRecord,
}));

vi.mock('../lib/redis.js', () => ({
  redis: {
    publish: mockRedisPublish,
    pipeline: mockRedisPipeline,
  },
}));

vi.mock('../lib/logger.js', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
  },
}));

import { createMessage } from '../controllers/createMessage.js';
import { editMessageText } from '../controllers/editMessageText.js';
import { deleteMessage } from '../controllers/deleteMessage.js';
import { publishMessage } from '../controllers/publishMessage.js';

function createMockRes() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe('chat-service message controllers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('createMessage', () => {
    it('returns 401 when req.user.id is missing', async () => {
      const req = { body: { text: 'hi', roomId: 'room-1' } } as Request;
      const res = createMockRes();

      await createMessage(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it('returns 403 when sender is not a room member', async () => {
      mockIsUserInRoom.mockResolvedValue(false);
      const req = {
        user: { id: 'user-1' },
        body: { text: 'hi', roomId: 'room-1' },
      } as unknown as Request;
      const res = createMockRes();

      await createMessage(req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockChatMessageCreate).not.toHaveBeenCalled();
    });

    it('creates message, publishes to Redis room channel, and returns 201', async () => {
      mockIsUserInRoom.mockResolvedValue(true);
      const fakeRecord = {
        id: 'msg-1',
        userId: 'user-1',
        roomId: 'room-1',
        text: 'hello world',
        attachments: null,
        parentId: null,
        parent: null,
        createdAt: new Date().toISOString(),
        senderUsername: 'alice',
        senderAvatarUrl: null,
        type: 'TEXT',
      };
      mockChatMessageCreate.mockResolvedValue({ id: 'msg-1' });
      mockToChatMessageRecord.mockReturnValue(fakeRecord);
      mockRedisPublish.mockResolvedValue(1);

      const req = {
        user: { id: 'user-1' },
        body: { text: 'hello world', roomId: 'room-1' },
      } as unknown as Request;
      const res = createMockRes();

      await createMessage(req, res);
      expect(mockChatMessageCreate).toHaveBeenCalledOnce();
      expect(mockRedisPublish).toHaveBeenCalledWith(
        'room:room-1',
        expect.stringContaining('"type":"chat_message"'),
      );
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, data: { message: fakeRecord } }),
      );
    });
  });

  describe('editMessageText', () => {
    it('returns 401 when req.user.id is missing', async () => {
      const req = {
        params: { id: 'msg-1' },
        body: { text: 'edited' },
      } as unknown as Request;
      const res = createMockRes();

      await editMessageText(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockChatMessageUpdate).not.toHaveBeenCalled();
    });

    it('returns 404 when message does not exist or is deleted', async () => {
      mockChatMessageFindUnique.mockResolvedValue({
        id: 'msg-1',
        roomId: 'room-1',
        userId: 'user-1',
        isDeleted: true,
      });

      const req = {
        user: { id: 'user-1' },
        params: { id: 'msg-1' },
        body: { text: 'edited' },
      } as unknown as Request;
      const res = createMockRes();

      await editMessageText(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(mockChatMessageUpdate).not.toHaveBeenCalled();
    });

    it('returns 403 when non-author attempts to edit message', async () => {
      mockChatMessageFindUnique.mockResolvedValue({
        id: 'msg-1',
        roomId: 'room-1',
        userId: 'author-1',
        isDeleted: false,
      });

      const req = {
        user: { id: 'attacker-1' },
        params: { id: 'msg-1' },
        body: { text: 'edited' },
      } as unknown as Request;
      const res = createMockRes();

      await editMessageText(req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockChatMessageUpdate).not.toHaveBeenCalled();
    });

    it('returns 403 when author is no longer a member of the room', async () => {
      mockChatMessageFindUnique.mockResolvedValue({
        id: 'msg-1',
        roomId: 'room-1',
        userId: 'user-1',
        isDeleted: false,
      });
      mockIsUserInRoom.mockResolvedValue(false);

      const req = {
        user: { id: 'user-1' },
        params: { id: 'msg-1' },
        body: { text: 'edited' },
      } as unknown as Request;
      const res = createMockRes();

      await editMessageText(req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockChatMessageUpdate).not.toHaveBeenCalled();
    });

    it('updates message text, publishes message_updated event, and returns 200', async () => {
      mockChatMessageFindUnique.mockResolvedValue({
        id: 'msg-1',
        roomId: 'room-1',
        userId: 'user-1',
        isDeleted: false,
      });
      mockIsUserInRoom.mockResolvedValue(true);
      const updatedRecord = {
        id: 'msg-1',
        userId: 'user-1',
        roomId: 'room-1',
        text: 'edited',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:01:00.000Z',
        senderUsername: 'alice',
        type: 'TEXT',
      };
      mockChatMessageUpdate.mockResolvedValue({ id: 'msg-1', text: 'edited' });
      mockToChatMessageRecord.mockReturnValue(updatedRecord);
      mockRedisPublish.mockResolvedValue(1);

      const req = {
        user: { id: 'user-1' },
        params: { id: 'msg-1' },
        body: { text: 'edited' },
      } as unknown as Request;
      const res = createMockRes();

      await editMessageText(req, res);
      expect(mockChatMessageUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'msg-1' },
          data: expect.objectContaining({ text: 'edited' }),
        }),
      );
      expect(mockRedisPublish).toHaveBeenCalledWith(
        'room:room-1',
        expect.stringContaining('"type":"message_updated"'),
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, data: { message: updatedRecord } }),
      );
    });
  });

  describe('deleteMessage', () => {
    it('returns 401 when req.user.id is missing', async () => {
      const req = {
        params: { id: 'msg-1' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMessage(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockChatMessageFindUnique).not.toHaveBeenCalled();
    });
    it('returns 404 when message does not exist', async () => {
      mockChatMessageFindUnique.mockResolvedValue(null);
      const req = {
        params: { id: 'missing' },
        user: { id: 'user-1' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMessage(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('returns 403 when non-author regular member tries to delete', async () => {
      mockChatMessageFindUnique.mockResolvedValue({
        id: 'msg-1',
        roomId: 'room-1',
        userId: 'author-1',
        isDeleted: false,
      });
      mockChatRoomMemberFindFirst.mockResolvedValue({ role: 'MEMBER' });

      const req = {
        params: { id: 'msg-1' },
        user: { id: 'other-user' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMessage(req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(mockChatMessageUpdate).not.toHaveBeenCalled();
    });

    it('allows room ADMIN to soft-delete another user message and publishes event', async () => {
      mockChatMessageFindUnique.mockResolvedValue({
        id: 'msg-1',
        roomId: 'room-1',
        userId: 'author-1',
        isDeleted: false,
      });
      mockChatRoomMemberFindFirst.mockResolvedValue({ role: 'ADMIN' });
      mockChatMessageUpdate.mockResolvedValue({ id: 'msg-1', roomId: 'room-1' });
      mockRedisPublish.mockResolvedValue(1);

      const req = {
        params: { id: 'msg-1' },
        user: { id: 'admin-user' },
      } as unknown as Request;
      const res = createMockRes();

      await deleteMessage(req, res);
      expect(mockChatMessageUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'msg-1' },
          data: expect.objectContaining({ isDeleted: true }),
        }),
      );
      expect(mockRedisPublish).toHaveBeenCalledWith(
        'room:room-1',
        expect.stringContaining('"type":"message_deleted"'),
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });
  });

  describe('publishMessage', () => {
    it('returns 401 when req.user.id is missing', async () => {
      const req = {
        body: { sender: 'victim-1', roomId: 'room-1', text: 'spoofed' },
      } as unknown as Request;
      const res = createMockRes();

      await publishMessage(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(mockIsUserInRoom).not.toHaveBeenCalled();
    });

    it('overrides sender with req.user.id and checks room membership for req.user.id', async () => {
      mockIsUserInRoom.mockResolvedValue(true);
      mockPipelineExec.mockResolvedValue([[null, '1-0'], [null, 1]]);

      const req = {
        user: { id: 'real-user' },
        body: { sender: 'victim-user', roomId: 'room-1', text: 'hello' },
      } as unknown as Request;
      const res = createMockRes();

      await publishMessage(req, res);

      expect(mockIsUserInRoom).toHaveBeenCalledWith('room-1', 'real-user');
      expect(mockPipelinePublish).toHaveBeenCalledWith(
        'room:room-1',
        expect.stringContaining('"sender":"real-user"'),
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });
  });
});
