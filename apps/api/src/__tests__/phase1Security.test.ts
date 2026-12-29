import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const { mockRedis, mockPrisma, mockAuth, mockPramaan } = vi.hoisted(() => ({
  mockRedis: {
    getdel: vi.fn(),
    sadd: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    publish: vi.fn().mockResolvedValue(1),
  },
  mockPrisma: {
    user: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
    },
    chatRoom: {
      findUnique: vi.fn(),
    },
    chatRoomMember: {
      createMany: vi.fn(),
    },
    chatMessage: {
      create: vi.fn(),
    },
  },
  mockAuth: {
    verifyIdToken: vi.fn(),
    issueAccessToken: vi.fn(),
  },
  mockPramaan: {
    handleCallback: vi.fn(),
    getUserInfo: vi.fn(),
  },
}));

vi.mock('../lib/redis.js', () => ({
  redis: mockRedis,
}));

vi.mock('../lib/auth.js', () => ({
  auth: mockAuth,
}));

vi.mock('../lib/pramaan.js', () => ({
  pramaan: mockPramaan,
}));

vi.mock('../lib/env.js', () => ({
  env: { NODE_ENV: 'test', WEB_APP_URL: 'http://localhost:3000' },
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
    RoomMemberRole: {
      OWNER: 'OWNER',
      ADMIN: 'ADMIN',
      MEMBER: 'MEMBER',
    },
    MessageType: {
      TEXT: 'TEXT',
      SYSTEM: 'SYSTEM',
    },
  };
});

vi.mock('../lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { searchUsers } from '../controllers/user/searchUsers.js';
import { getUser } from '../controllers/user/getUser.js';
import { createUser } from '../controllers/user/createUser.js';
import { getRoom } from '../controllers/room/getRoom.js';
import { addRoomMembers } from '../controllers/room/addRoomMembers.js';
import { loadStoredTransaction, oauthCallBack } from '../controllers/auth/authentication.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { AppError } from '../utils/appError.js';

function createMockRes() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.redirect = vi.fn().mockReturnValue(res);
  res.cookie = vi.fn().mockReturnValue(res);
  res.clearCookie = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe('Phase 1 security & authorization fixes (http-service)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('searchUsers', () => {
    it('rejects unauthenticated callers (401)', async () => {
      const req = { query: { q: 'alice' } } as unknown as Request;
      const res = createMockRes();
      await expect(searchUsers(req, res)).rejects.toMatchObject({ statusCode: 401 });
    });

    it('searches only username/name and omits email PII from returned records', async () => {
      const now = new Date('2026-01-01T00:00:00.000Z');
      mockPrisma.user.findMany.mockResolvedValue([
        {
          id: 'u-2',
          email: 'bob@private.com',
          username: 'bob',
          name: 'Bob',
          bio: null,
          avatarUrl: null,
          lastLogin: null,
          createdAt: now,
          updatedAt: now,
        },
      ]);

      const req = {
        user: { id: 'u-1' },
        query: { q: 'bob' },
      } as unknown as Request;
      const res = createMockRes();

      await searchUsers(req, res);

      expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { username: { contains: 'bob', mode: 'insensitive' } },
              { name: { contains: 'bob', mode: 'insensitive' } },
            ],
          },
        }),
      );
      const jsonArg = (res.json as ReturnType<typeof vi.fn>).mock.calls[0]![0];
      expect(jsonArg.data.users).toHaveLength(1);
      expect(jsonArg.data.users[0]).not.toHaveProperty('email');
      expect(jsonArg.data.users[0].username).toBe('bob');
    });
  });

  describe('getUser', () => {
    it('rejects unauthenticated callers (401)', async () => {
      const req = { params: { id: 'u-2' }, query: {} } as unknown as Request;
      const res = createMockRes();
      await expect(getUser(req, res)).rejects.toMatchObject({ statusCode: 401 });
    });

    it('forbids looking up another user by email (403)', async () => {
      const req = {
        user: { id: 'u-1', email: 'me@example.com' },
        params: {},
        query: { email: 'other@example.com' },
      } as unknown as Request;
      const res = createMockRes();

      await expect(getUser(req, res)).rejects.toMatchObject({ statusCode: 403 });
      expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('includes email for self and omits email when fetching another user', async () => {
      const now = new Date('2026-01-01T00:00:00.000Z');
      const dbUser = {
        id: 'u-2',
        email: 'other@example.com',
        username: 'other',
        name: 'Other',
        bio: null,
        avatarUrl: null,
        lastLogin: null,
        createdAt: now,
        updatedAt: now,
      };

      mockPrisma.user.findFirst.mockResolvedValueOnce(dbUser);
      const resOther = createMockRes();
      await getUser(
        { user: { id: 'u-1' }, params: { id: 'u-2' }, query: {} } as unknown as Request,
        resOther,
      );
      expect((resOther.json as ReturnType<typeof vi.fn>).mock.calls[0]![0].data.user).not.toHaveProperty(
        'email',
      );

      mockPrisma.user.findFirst.mockResolvedValueOnce({ ...dbUser, id: 'u-1', email: 'me@example.com' });
      const resSelf = createMockRes();
      await getUser({ user: { id: 'u-1' }, params: { id: 'u-1' }, query: {} } as unknown as Request, resSelf);
      expect((resSelf.json as ReturnType<typeof vi.fn>).mock.calls[0]![0].data.user.email).toBe(
        'me@example.com',
      );
    });
  });

  describe('createUser', () => {
    it('rejects direct user creation (403)', async () => {
      const req = { body: { email: 'a@b.com', username: 'alice' } } as unknown as Request;
      const res = createMockRes();
      await expect(createUser(req, res)).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  describe('getRoom', () => {
    it('rejects non-members for private rooms (403) and allows room members (200)', async () => {
      const now = new Date('2026-01-01T00:00:00.000Z');
      mockPrisma.chatRoom.findUnique.mockResolvedValue({
        id: 'room-1',
        type: 'GROUP',
        name: 'Secret',
        description: null,
        avatarUrl: null,
        isPrivate: true,
        topics: [],
        creatorId: 'owner-1',
        createdAt: now,
        updatedAt: now,
        creator: null,
        members: [
          { id: 'm1', roomId: 'room-1', userId: 'member-1', role: 'MEMBER', createdAt: now, user: null },
        ],
      });

      await expect(
        getRoom(
          { user: { id: 'outsider-1' }, params: { id: 'room-1' } } as unknown as Request,
          createMockRes(),
        ),
      ).rejects.toMatchObject({ statusCode: 403 });

      const resMember = createMockRes();
      await getRoom({ user: { id: 'member-1' }, params: { id: 'room-1' } } as unknown as Request, resMember);
      expect(resMember.status).toHaveBeenCalledWith(200);
    });
  });

  describe('addRoomMembers', () => {
    it('rejects regular members (403) and DIRECT rooms (400), allows ADMIN (201)', async () => {
      mockPrisma.chatRoom.findUnique.mockResolvedValueOnce({
        id: 'dm-1',
        type: 'DIRECT',
        creatorId: null,
        members: [{ userId: 'u-1', role: 'MEMBER' }],
      });
      await expect(
        addRoomMembers(
          { user: { id: 'u-1' }, params: { id: 'dm-1' }, body: { usernames: ['bob'] } } as unknown as Request,
          createMockRes(),
        ),
      ).rejects.toMatchObject({ statusCode: 400 });

      mockPrisma.chatRoom.findUnique.mockResolvedValueOnce({
        id: 'grp-1',
        type: 'GROUP',
        creatorId: 'owner-1',
        members: [{ userId: 'u-1', role: 'MEMBER' }],
      });
      await expect(
        addRoomMembers(
          {
            user: { id: 'u-1' },
            params: { id: 'grp-1' },
            body: { usernames: ['bob'] },
          } as unknown as Request,
          createMockRes(),
        ),
      ).rejects.toMatchObject({ statusCode: 403 });

      const now = new Date('2026-01-01T00:00:00.000Z');
      mockPrisma.chatRoom.findUnique
        .mockResolvedValueOnce({
          id: 'grp-1',
          type: 'GROUP',
          creatorId: 'owner-1',
          members: [{ userId: 'admin-1', role: 'ADMIN' }],
        })
        .mockResolvedValueOnce({
          id: 'grp-1',
          type: 'GROUP',
          name: 'Team',
          description: null,
          avatarUrl: null,
          creatorId: 'owner-1',
          createdAt: now,
          updatedAt: now,
          creator: null,
          members: [],
        });
      mockPrisma.user.findMany.mockResolvedValueOnce([
        { id: 'u-bob', username: 'bob', name: 'Bob', avatarUrl: null },
      ]);
      mockPrisma.chatRoomMember.createMany.mockResolvedValueOnce({ count: 1 });
      mockPrisma.chatMessage.create.mockResolvedValueOnce({});

      const resAdmin = createMockRes();
      await addRoomMembers(
        {
          user: { id: 'admin-1' },
          params: { id: 'grp-1' },
          body: { usernames: ['bob'] },
        } as unknown as Request,
        resAdmin,
      );
      expect(resAdmin.status).toHaveBeenCalledWith(201);
    });
  });

  describe('OAuth transaction & ID token fail-closed hardening', () => {
    it('loadStoredTransaction uses redis.getdel and rejects mismatched or missing Redis state', async () => {
      mockRedis.getdel.mockResolvedValueOnce(null);
      expect(await loadStoredTransaction('oauth:pramaan:s1', 's1')).toBeNull();

      mockRedis.getdel.mockResolvedValueOnce(JSON.stringify({ state: 'other', mode: 'signin' }));
      expect(await loadStoredTransaction('oauth:pramaan:s1', 's1')).toBeNull();

      mockRedis.getdel.mockResolvedValueOnce(JSON.stringify({ state: 's1', mode: 'signin' }));
      expect(await loadStoredTransaction('oauth:pramaan:s1', 's1')).toEqual({
        state: 's1',
        mode: 'signin',
      });
    });

    it('oauthCallBack fails closed when verifyIdToken rejects', async () => {
      mockRedis.getdel.mockResolvedValueOnce(
        JSON.stringify({ state: 'state-1', nonce: 'nonce-1', mode: 'signin' }),
      );
      mockPramaan.handleCallback.mockResolvedValueOnce({
        idToken: 'bad.jwt.token',
        accessToken: 'access-1',
      });
      mockAuth.verifyIdToken.mockRejectedValueOnce(new Error('Invalid ID token signature'));

      const req = {
        query: { code: 'code-1', state: 'state-1' },
        cookies: {},
      } as unknown as Request;
      const res = createMockRes();

      await oauthCallBack(req, res);

      expect(mockPramaan.getUserInfo).not.toHaveBeenCalled();
      expect(mockAuth.issueAccessToken).not.toHaveBeenCalled();
      expect(res.redirect).toHaveBeenCalledWith(
        expect.stringContaining('error=Authentication+failed.+Please+try+again.'),
      );
    });
  });

  describe('errorHandler sanitization', () => {
    it('hides raw error messages for unexpected 500 errors and preserves AppError messages', () => {
      const res500 = createMockRes();
      errorHandler(
        new Error('SELECT * FROM secret_table failed'),
        {} as Request,
        res500,
        vi.fn() as NextFunction,
      );
      expect(res500.status).toHaveBeenCalledWith(500);
      expect(res500.json).toHaveBeenCalledWith({ success: false, error: 'Internal Server Error' });

      const res403 = createMockRes();
      errorHandler(new AppError('Forbidden', 403), {} as Request, res403, vi.fn() as NextFunction);
      expect(res403.status).toHaveBeenCalledWith(403);
      expect(res403.json).toHaveBeenCalledWith({ success: false, error: 'Forbidden' });
    });
  });
});
