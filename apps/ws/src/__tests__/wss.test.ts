import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';

type MockUpgradeRequest = {
  url: string;
  headers: Record<string, string | undefined>;
  user?: unknown;
  sessionId?: string;
};

type VerifyClient = (
  info: { req: MockUpgradeRequest },
  callback: (accepted: boolean, statusCode?: number, message?: string) => void,
) => void;

const {
  mockRedisGetdel,
  mockRedisHset,
  mockRedisExpire,
  mockRedisSet,
  mockRedisPublish,
  mockRedisHdel,
  mockRedisHlen,
  mockRedisDel,
  mockRegisterClient,
  mockUnregisterClient,
  mockAuthorizeAndJoinRoom,
  mockIsSocketInRoom,
  mockGetSocketRoomIds,
  mockPublishPresence,
  mockJoinRoom,
  mockLeaveRoom,
  capturedOptions,
} = vi.hoisted(() => ({
  mockRedisGetdel: vi.fn(),
  mockRedisHset: vi.fn(),
  mockRedisExpire: vi.fn().mockResolvedValue(1),
  mockRedisSet: vi.fn(),
  mockRedisPublish: vi.fn().mockResolvedValue(1),
  mockRedisHdel: vi.fn(),
  mockRedisHlen: vi.fn().mockResolvedValue(1),
  mockRedisDel: vi.fn(),
  mockRegisterClient: vi.fn(),
  mockUnregisterClient: vi.fn(),
  mockAuthorizeAndJoinRoom: vi.fn(),
  mockIsSocketInRoom: vi.fn(),
  mockGetSocketRoomIds: vi.fn().mockReturnValue(['r1']),
  mockPublishPresence: vi.fn().mockResolvedValue(undefined),
  mockJoinRoom: vi.fn(),
  mockLeaveRoom: vi.fn(),
  capturedOptions: { value: null as null | { verifyClient: VerifyClient } },
}));

vi.mock('ws', async () => {
  const { EventEmitter: NodeEventEmitter } = await import('events');
  class MockWebSocketServer extends NodeEventEmitter {
    clients = new Set();
    constructor(options: { verifyClient: VerifyClient }) {
      super();
      capturedOptions.value = options;
    }
    close(cb?: (err?: Error) => void) {
      cb?.();
    }
  }
  return { WebSocketServer: MockWebSocketServer };
});

vi.mock('../env.js', () => ({
  env: {
    WS_SERVICE_URL: 'http://localhost:3002',
    INSTANCE_NAME: 'ws-test-1',
    GATEWAY_INTERNAL_SECRET: 'test-gateway-secret',
  },
}));

vi.mock('@repo/env', () => ({
  resolveServicePort: () => 0,
}));

vi.mock('@repo/db', async () => {
  const { mockPrisma8, and, or, not, isUniqueViolation } = await import('../../../../test/prisma-mock.js');
  return {
    and,
    or,
    not,
    isUniqueViolation,
    prisma: mockPrisma8({
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    }),
  };
});

vi.mock('../redis.js', () => ({
  redis: {
    getdel: mockRedisGetdel,
    hset: mockRedisHset,
    expire: mockRedisExpire,
    set: mockRedisSet,
    publish: mockRedisPublish,
    hdel: mockRedisHdel,
    hlen: mockRedisHlen,
    del: mockRedisDel,
  },
}));

vi.mock('../subscriptionManager.js', () => ({
  subscriptionManager: {
    registerClient: mockRegisterClient,
    unregisterClient: mockUnregisterClient,
    authorizeAndJoinRoom: mockAuthorizeAndJoinRoom,
    isSocketInRoom: mockIsSocketInRoom,
    isRoomMember: vi.fn().mockResolvedValue(true),
    getSocketRoomIds: mockGetSocketRoomIds,
    publishPresence: mockPublishPresence,
    joinRoom: mockJoinRoom,
    leaveRoom: mockLeaveRoom,
  },
}));

vi.mock('../logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { startWebSocketServer } from '../wss.js';

describe('ws startWebSocketServer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects verifyClient when x-gateway-secret or ticket is missing/invalid, and accepts valid secret + ticket', async () => {
    const wss = await startWebSocketServer();
    expect(wss).toBeDefined();
    const verifyClient = capturedOptions.value!.verifyClient;

    // Missing gateway secret
    const cbNoSecret = vi.fn();
    verifyClient({ req: { url: '/ws?ticket=t1', headers: {} } }, cbNoSecret);
    expect(cbNoSecret).toHaveBeenCalledWith(false, 403, 'Forbidden');

    // Missing ticket (with valid secret)
    const cbMissing = vi.fn();
    verifyClient({ req: { url: '/ws', headers: { 'x-gateway-secret': 'test-gateway-secret' } } }, cbMissing);
    expect(cbMissing).toHaveBeenCalledWith(false, 401, 'Unauthorized');

    // Invalid / expired ticket
    mockRedisGetdel.mockResolvedValueOnce(null);
    const cbInvalid = vi.fn();
    verifyClient(
      {
        req: {
          url: '/ws?ticket=bad-ticket',
          headers: { 'x-gateway-secret': 'test-gateway-secret' },
        },
      },
      cbInvalid,
    );
    await vi.waitFor(() => expect(cbInvalid).toHaveBeenCalledWith(false, 401, 'Unauthorized'));

    // Valid secret + valid ticket
    const user = { id: 'u1', username: 'alice', email: 'a@b.com' };
    mockRedisGetdel.mockResolvedValueOnce(JSON.stringify(user));
    const reqObj: MockUpgradeRequest = {
      url: '/ws?ticket=good-ticket',
      headers: { 'x-gateway-secret': 'test-gateway-secret' },
    };
    const cbValid = vi.fn();
    verifyClient({ req: reqObj }, cbValid);
    await vi.waitFor(() => expect(cbValid).toHaveBeenCalledWith(true));
    expect(reqObj.user).toEqual(user);
    expect(reqObj.sessionId).toBe('good-ticket');
  });

  it('handles connection, pong TTL refresh, typing, join_room/leave_room, and multi-tab close cleanup', async () => {
    const wss = await startWebSocketServer();
    const socket = new EventEmitter() as EventEmitter & {
      isAlive: boolean;
      readyState: number;
      sessionId: string;
      user: { id: string; username: string };
      send: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    };
    socket.readyState = 1;
    socket.send = vi.fn();
    socket.close = vi.fn();

    mockAuthorizeAndJoinRoom.mockResolvedValueOnce(true);
    mockRedisHlen.mockResolvedValueOnce(1);

    const authedReq = {
      sessionId: 'sess-1',
      user: { id: 'u1', username: 'alice' },
    };

    wss.emit('connection', socket, authedReq);

    await vi.waitFor(() => expect(mockRegisterClient).toHaveBeenCalledWith(socket));
    expect(mockRedisHset).toHaveBeenCalledWith(
      'ws:user:u1:sessions',
      'sess-1',
      expect.stringContaining('"uid":"u1"'),
    );
    expect(mockRedisExpire).toHaveBeenCalledWith('ws:user:u1:sessions', 120);
    expect(mockRedisSet).not.toHaveBeenCalled();
    expect(mockPublishPresence).toHaveBeenCalledWith(['r1'], 'u1', 'online');

    // Heartbeat pong refreshes TTL
    socket.emit('pong');
    await vi.waitFor(() => expect(mockRedisExpire).toHaveBeenCalledTimes(2));

    // Typing event in joined room publishes to room channel
    mockIsSocketInRoom.mockReturnValueOnce(true);
    socket.emit('message', Buffer.from(JSON.stringify({ type: 'typing', roomId: 'r1', isTyping: true })));
    await vi.waitFor(() =>
      expect(mockRedisPublish).toHaveBeenCalledWith('room:r1', expect.stringContaining('"type":"typing"')),
    );

    // Typing event in unjoined room is ignored
    mockIsSocketInRoom.mockReturnValueOnce(false);
    socket.emit(
      'message',
      Buffer.from(JSON.stringify({ type: 'typing', roomId: 'r-other', isTyping: true })),
    );
    expect(mockRedisPublish).toHaveBeenCalledTimes(1);

    // Emit authorized join_room and leave_room messages
    socket.emit('message', Buffer.from(JSON.stringify({ type: 'join_room', roomId: 'r1' })));
    await vi.waitFor(() => expect(mockAuthorizeAndJoinRoom).toHaveBeenCalledWith(socket, 'r1'));

    // Emit unauthorized join_room -> rejects with FORBIDDEN error frame
    mockAuthorizeAndJoinRoom.mockResolvedValueOnce(false);
    socket.emit('message', Buffer.from(JSON.stringify({ type: 'join_room', roomId: 'r-secret' })));
    await vi.waitFor(() =>
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('"code":"FORBIDDEN"')),
    );

    socket.emit('message', Buffer.from(JSON.stringify({ type: 'leave_room', roomId: 'r1' })));
    await vi.waitFor(() => expect(mockLeaveRoom).toHaveBeenCalledWith(socket, 'r1'));

    // Emit close when 0 sessions remain -> deletes session hash and publishes offline presence
    mockRedisHlen.mockResolvedValueOnce(0);
    socket.emit('close', 1000, Buffer.from('normal'));
    await vi.waitFor(() => expect(mockRedisDel).toHaveBeenCalledWith('ws:user:u1:sessions'));
    expect(mockUnregisterClient).toHaveBeenCalledWith(socket);
    expect(mockRedisHdel).toHaveBeenCalledWith('ws:user:u1:sessions', 'sess-1');
    expect(mockPublishPresence).toHaveBeenCalledWith(['r1'], 'u1', 'offline');
    expect(mockRedisDel).not.toHaveBeenCalledWith('ws-map:u1');

    wss.emit('close');
  });
});
