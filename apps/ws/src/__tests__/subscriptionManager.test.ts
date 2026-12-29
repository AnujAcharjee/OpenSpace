import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockSubscriber, mockRedis, mockPrisma } = vi.hoisted(() => ({
  mockSubscriber: {
    subscribe: vi.fn().mockResolvedValue(1),
    unsubscribe: vi.fn().mockResolvedValue(1),
    on: vi.fn(),
  },
  mockRedis: {
    sismember: vi.fn().mockResolvedValue(0),
  },
  mockPrisma: {
    chatRoomMember: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
  },
}));

vi.mock('../redis.js', () => ({
  redisSub: mockSubscriber,
  redis: mockRedis,
}));

vi.mock('../logger.js', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('@repo/db', async () => {
  const { mockPrisma8, and, or, not, isUniqueViolation } = await import('../../../../test/prisma-mock.js');
  return { and, or, not, isUniqueViolation, prisma: mockPrisma8(mockPrisma) };
});

import { SubscriptionManager } from '../subscriptionManager.js';
import type { AppWebSocket } from '../types/wss.js';

const VALID_ROOM_ID = 'a0000000-0000-0000-0000-000000000001';
const VALID_USER_ID_1 = 'b0000000-0000-0000-0000-000000000001';
const VALID_USER_ID_2 = 'b0000000-0000-0000-0000-000000000002';
const VALID_USER_ID_3 = 'b0000000-0000-0000-0000-000000000003';
const VALID_MSG_ID = 'c0000000-0000-0000-0000-000000000001';

function createMockSocket(sessionId: string, userId: string, username: string): AppWebSocket {
  return {
    sessionId,
    user: { id: userId, username, email: `${username}@example.com`, avatarUrl: null },
    isAlive: true,
    readyState: 1, // WebSocket.OPEN
    send: vi.fn(),
    terminate: vi.fn(),
    ping: vi.fn(),
  } as unknown as AppWebSocket;
}

function emitRedisMessage(channel: string, payload: string) {
  const listener = mockSubscriber.on.mock.calls.find(([event]) => event === 'message')?.[1];
  listener(channel, payload);
}

describe('WebSocket Service - SubscriptionManager', () => {
  let manager: SubscriptionManager;

  beforeEach(() => {
    vi.clearAllMocks();
    manager = new SubscriptionManager();
    manager.initRedisListener();
  });

  it('should subscribe to Redis room channel when the first client joins the room', async () => {
    const socket = createMockSocket('session-1', VALID_USER_ID_1, 'alice');

    await manager.registerClient(socket);
    await manager.joinRoom(socket, VALID_ROOM_ID);

    expect(mockSubscriber.subscribe).toHaveBeenCalledWith(`room:${VALID_ROOM_ID}`);
  });

  it('should not re-subscribe to Redis room channel if another client on the same node joins', async () => {
    const socket1 = createMockSocket('session-1', VALID_USER_ID_1, 'alice');
    const socket2 = createMockSocket('session-2', VALID_USER_ID_2, 'bob');

    await manager.registerClient(socket1);
    await manager.registerClient(socket2);

    await manager.joinRoom(socket1, VALID_ROOM_ID);
    expect(mockSubscriber.subscribe).toHaveBeenCalledWith(`room:${VALID_ROOM_ID}`);

    const callCountAfterFirst = mockSubscriber.subscribe.mock.calls.filter(
      ([channel]) => channel === `room:${VALID_ROOM_ID}`,
    ).length;
    expect(callCountAfterFirst).toBe(1);

    await manager.joinRoom(socket2, VALID_ROOM_ID);

    const callCountAfterSecond = mockSubscriber.subscribe.mock.calls.filter(
      ([channel]) => channel === `room:${VALID_ROOM_ID}`,
    ).length;
    expect(callCountAfterSecond).toBe(1);
  });

  it('should unsubscribe from Redis room channel only when the last client leaves the room', async () => {
    const socket1 = createMockSocket('session-1', VALID_USER_ID_1, 'alice');
    const socket2 = createMockSocket('session-2', VALID_USER_ID_2, 'bob');

    await manager.registerClient(socket1);
    await manager.registerClient(socket2);

    await manager.joinRoom(socket1, VALID_ROOM_ID);
    await manager.joinRoom(socket2, VALID_ROOM_ID);

    await manager.leaveRoom(socket1, VALID_ROOM_ID);
    expect(mockSubscriber.unsubscribe).not.toHaveBeenCalledWith(`room:${VALID_ROOM_ID}`);

    await manager.leaveRoom(socket2, VALID_ROOM_ID);
    expect(mockSubscriber.unsubscribe).toHaveBeenCalledWith(`room:${VALID_ROOM_ID}`);
  });

  it('should forward room messages to all local clients in that room', async () => {
    const socket1 = createMockSocket('session-1', VALID_USER_ID_1, 'alice');
    const socket2 = createMockSocket('session-2', VALID_USER_ID_2, 'bob');
    const socket3 = createMockSocket('session-3', VALID_USER_ID_3, 'charlie');

    await manager.registerClient(socket1);
    await manager.registerClient(socket2);
    await manager.registerClient(socket3);

    await manager.joinRoom(socket1, VALID_ROOM_ID);
    await manager.joinRoom(socket2, VALID_ROOM_ID);

    const testMessage = JSON.stringify({
      type: 'chat_message',
      payload: {
        id: VALID_MSG_ID,
        sender: VALID_USER_ID_1,
        roomId: VALID_ROOM_ID,
        text: 'Hello room 100',
        createdAt: new Date().toISOString(),
      },
    });

    mockPrisma.chatRoomMember.findMany.mockResolvedValueOnce([
      { userId: VALID_USER_ID_1 },
      { userId: VALID_USER_ID_2 },
    ]);
    emitRedisMessage(`room:${VALID_ROOM_ID}`, testMessage);
    await vi.waitFor(() => expect(socket2.send).toHaveBeenCalled());

    expect(socket1.send).toHaveBeenCalled();
    const sentData1 = JSON.parse(vi.mocked(socket1.send).mock.calls[0]![0].toString());
    expect(sentData1.type).toBe('chat_message');
    expect(sentData1.payload.text).toBe('Hello room 100');

    expect(socket2.send).toHaveBeenCalled();
    const sentData2 = JSON.parse(vi.mocked(socket2.send).mock.calls[0]![0].toString());
    expect(sentData2.type).toBe('chat_message');
    expect(sentData2.payload.text).toBe('Hello room 100');

    expect(socket3.send).not.toHaveBeenCalled();
  });

  it('authorizes joins using PostgreSQL, even when Redis still lists a revoked member', async () => {
    const socket = createMockSocket('session-1', VALID_USER_ID_1, 'alice');

    mockRedis.sismember.mockResolvedValueOnce(1);
    mockPrisma.chatRoomMember.findUnique.mockResolvedValueOnce(null);

    const denied = await manager.authorizeAndJoinRoom(socket, VALID_ROOM_ID);
    expect(denied).toBe(false);
    expect(mockSubscriber.subscribe).not.toHaveBeenCalledWith(`room:${VALID_ROOM_ID}`);

    mockPrisma.chatRoomMember.findUnique.mockResolvedValueOnce({ id: 'member-1' });

    const allowedFromDb = await manager.authorizeAndJoinRoom(socket, VALID_ROOM_ID);
    expect(allowedFromDb).toBe(true);
    expect(mockRedis.sismember).not.toHaveBeenCalled();
    expect(mockSubscriber.subscribe).toHaveBeenCalledWith(`room:${VALID_ROOM_ID}`);
  });

  it('evicts every revoked tab before delivering room content when the removal event is missed', async () => {
    const firstTab = createMockSocket('session-1', VALID_USER_ID_1, 'alice');
    const secondTab = createMockSocket('session-2', VALID_USER_ID_1, 'alice');
    const member = createMockSocket('session-3', VALID_USER_ID_2, 'bob');
    for (const socket of [firstTab, secondTab, member]) await manager.joinRoom(socket, VALID_ROOM_ID);

    mockPrisma.chatRoomMember.findMany.mockResolvedValueOnce([{ userId: VALID_USER_ID_2 }]);
    emitRedisMessage(
      `room:${VALID_ROOM_ID}`,
      JSON.stringify({
        type: 'chat_message',
        payload: {
          id: VALID_MSG_ID,
          sender: VALID_USER_ID_2,
          roomId: VALID_ROOM_ID,
          text: 'For current members',
          createdAt: new Date().toISOString(),
        },
      }),
    );

    await vi.waitFor(() =>
      expect(member.send).toHaveBeenCalledWith(expect.stringContaining('For current members')),
    );
    for (const tab of [firstTab, secondTab]) {
      expect(manager.isSocketInRoom(tab, VALID_ROOM_ID)).toBe(false);
      expect(tab.send).toHaveBeenCalledTimes(1);
      expect(tab.send).toHaveBeenCalledWith(expect.stringContaining('"type":"room_member_removed"'));
    }
    expect(mockPrisma.chatRoomMember.findMany).toHaveBeenCalledWith({
      where: { roomId: VALID_ROOM_ID, userId: { in: [VALID_USER_ID_1, VALID_USER_ID_2] } },
      select: { userId: true },
    });
  });

  it('batches room subscriptions in registerClient and routes typing/presence messages', async () => {
    const VALID_ROOM_ID_2 = 'a0000000-0000-0000-0000-000000000002';
    mockPrisma.chatRoomMember.findMany.mockResolvedValueOnce([
      { roomId: VALID_ROOM_ID },
      { roomId: VALID_ROOM_ID_2 },
    ]);

    const socket1 = createMockSocket('session-1', VALID_USER_ID_1, 'alice');
    const socket2 = createMockSocket('session-2', VALID_USER_ID_2, 'bob');

    await manager.registerClient(socket1);
    expect(mockSubscriber.subscribe).toHaveBeenCalledWith(`room:${VALID_ROOM_ID}`, `room:${VALID_ROOM_ID_2}`);

    await manager.joinRoom(socket2, VALID_ROOM_ID);

    // Both deliveries still use the database and run in Redis arrival order.
    mockPrisma.chatRoomMember.findMany
      .mockResolvedValueOnce([{ userId: VALID_USER_ID_1 }, { userId: VALID_USER_ID_2 }])
      .mockResolvedValueOnce([{ userId: VALID_USER_ID_1 }, { userId: VALID_USER_ID_2 }]);
    emitRedisMessage(
      `room:${VALID_ROOM_ID}`,
      JSON.stringify({
        type: 'typing',
        payload: {
          roomId: VALID_ROOM_ID,
          userId: VALID_USER_ID_1,
          username: 'alice',
          isTyping: true,
        },
      }),
    );
    emitRedisMessage(
      `room:${VALID_ROOM_ID}`,
      JSON.stringify({
        type: 'presence_update',
        payload: {
          userId: VALID_USER_ID_1,
          roomId: VALID_ROOM_ID,
          status: 'online',
        },
      }),
    );
    await vi.waitFor(() => expect(socket2.send).toHaveBeenCalledTimes(2));
    expect(socket1.send).toHaveBeenCalledTimes(1);
    expect(socket1.send).toHaveBeenCalledWith(expect.stringContaining('"type":"presence_update"'));
    expect(socket2.send).toHaveBeenNthCalledWith(1, expect.stringContaining('"type":"typing"'));
    expect(socket2.send).toHaveBeenNthCalledWith(2, expect.stringContaining('"type":"presence_update"'));
  });
});
