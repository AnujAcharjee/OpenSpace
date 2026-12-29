import { and } from '@repo/db';
import { WebSocket } from 'ws';
import { prisma } from '@repo/db';
import {
  chatMessagePayloadSchema,
  messageDeletedPayloadSchema,
  messageUpdatedPayloadSchema,
  roomMemberRemovedPayloadSchema,
  notificationPayloadSchema,
  roomJoinedPayloadSchema,
  roomUpdatedPayloadSchema,
  roomDeletedPayloadSchema,
  presenceUpdatePayloadSchema,
  typingPayloadSchema,
  type WsMessage,
} from '@repo/validation';
import { redis, redisSub } from './redis.js';
import { logger } from './logger.js';
import type { AppWebSocket } from './types/wss.js';

export class SubscriptionManager {
  private roomSockets = new Map<string, Set<AppWebSocket>>();
  private userSockets = new Map<string, Set<AppWebSocket>>();
  private socketRooms = new WeakMap<AppWebSocket, Set<string>>();
  private roomDeliveries = new Map<string, Promise<void>>();
  private isListening = false;

  public initRedisListener(): void {
    if (this.isListening) return;

    redisSub.on('message', (channel: string, message: string) => {
      try {
        if (channel.startsWith('room:')) {
          const roomId = channel.slice('room:'.length);
          this.enqueueRoomMessage(roomId, message);
          return;
        }

        if (channel.startsWith('user:')) {
          const userId = channel.slice('user:'.length);
          void this.handleUserMessage(userId, message);
          return;
        }

        // Backward compatibility fallback for legacy global channel
        if (channel === 'chat-messages') {
          this.handleLegacyGlobalMessage(message);
        }
      } catch (err) {
        logger.error({ err, channel, message }, 'Error handling Redis message');
      }
    });

    this.isListening = true;
    logger.info('SubscriptionManager Redis listener initialized');
  }

  private enqueueRoomMessage(roomId: string, rawMessage: string): void {
    // Preserve Pub/Sub order for this room while checking recipients in PostgreSQL.
    const previous = this.roomDeliveries.get(roomId) ?? Promise.resolve();
    const delivery = previous.then(() => this.handleRoomMessage(roomId, rawMessage));
    this.roomDeliveries.set(roomId, delivery);
    void delivery.finally(() => {
      if (this.roomDeliveries.get(roomId) === delivery) this.roomDeliveries.delete(roomId);
    });
  }

  private async handleRoomMessage(roomId: string, rawMessage: string): Promise<void> {
    const sockets = this.roomSockets.get(roomId);
    if (!sockets || sockets.size === 0) {
      return;
    }

    try {
      const raw = JSON.parse(rawMessage);
      let wsMessage: WsMessage | null = null;

      if (raw.type === 'chat_message' || (!raw.type && (raw.sender || raw.text))) {
        const payload = chatMessagePayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'chat_message',
            payload: payload.data,
          };
        }
      } else if (raw.type === 'message_updated') {
        const payload = messageUpdatedPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'message_updated',
            payload: payload.data,
          };
        }
      } else if (raw.type === 'message_deleted') {
        const payload = messageDeletedPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'message_deleted',
            payload: payload.data,
          };
        }
      } else if (raw.type === 'room_member_removed' || (!raw.type && raw.removedUserId)) {
        const payload = roomMemberRemovedPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'room_member_removed',
            payload: payload.data,
          };
        }
      } else if (raw.type === 'room_updated') {
        const payload = roomUpdatedPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'room_updated',
            payload: payload.data,
          };
        }
      } else if (raw.type === 'room_deleted') {
        const payload = roomDeletedPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'room_deleted',
            payload: payload.data,
          };
        }
      } else if (raw.type === 'presence_update') {
        const payload = presenceUpdatePayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'presence_update',
            payload: payload.data,
          };
        }
      } else if (raw.type === 'typing') {
        const payload = typingPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'typing',
            payload: payload.data,
          };
        }
      }

      if (!wsMessage) {
        logger.warn({ rawMessage, roomId }, 'Unrecognized room message schema');
        return;
      }

      const wsStrMessage = JSON.stringify(wsMessage);
      const typingSenderId = wsMessage.type === 'typing' ? wsMessage.payload.userId : null;
      const recipients = [...sockets];
      const memberIds = new Set<string>();
      if (wsMessage.type !== 'room_deleted') {
        const userIds = [...new Set(recipients.map((client) => client.user.id))];
        const memberships = await prisma.orm.public.ChatRoomMember.where((row) =>
          and(row.roomId.eq(roomId), row.userId.in(userIds)),
        )
          .select('userId')
          .all();
        for (const { userId } of memberships) memberIds.add(userId);
      }

      for (const client of recipients) {
        if (!this.isSocketInRoom(client, roomId)) continue;
        if (wsMessage.type === 'room_deleted') {
          this.evictRoomSocket(client, roomId);
        } else if (!memberIds.has(client.user.id)) {
          this.evictRoomSocket(client, roomId);
          if (client.readyState === WebSocket.OPEN) {
            client.send(
              JSON.stringify({
                type: 'room_member_removed',
                payload: { roomId, removedUserId: client.user.id, removedUsername: client.user.username },
              }),
            );
          }
          continue;
        }
        if (typingSenderId && client.user?.id === typingSenderId) {
          continue;
        }
        if (client.readyState === WebSocket.OPEN) {
          client.send(wsStrMessage);
        }
      }

      logger.debug(
        { roomId, clientCount: sockets.size, type: wsMessage.type },
        'Dispatched room message to local subscribers',
      );
    } catch (err) {
      logger.error({ err, roomId }, 'Failed to dispatch room message');
    }
  }

  private evictRoomSocket(client: AppWebSocket, roomId: string): void {
    void this.leaveRoom(client, roomId).catch((error) => {
      logger.warn({ error, roomId }, 'Failed to unsubscribe from room channel');
    });
  }

  private async handleUserMessage(userId: string, rawMessage: string): Promise<void> {
    const sockets = this.userSockets.get(userId);
    if (!sockets || sockets.size === 0) {
      return;
    }

    try {
      const raw = JSON.parse(rawMessage);
      let wsMessage: WsMessage | null = null;

      if (raw.type === 'room_member_removed' || (!raw.type && raw.removedUserId)) {
        const payload = roomMemberRemovedPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success && payload.data.removedUserId === userId) {
          if (await this.isRoomMember(payload.data.roomId, userId)) return;
          wsMessage = {
            type: 'room_member_removed',
            payload: payload.data,
          };
          for (const client of sockets) this.evictRoomSocket(client, payload.data.roomId);
        }
      } else if (raw.type === 'notification') {
        const payload = notificationPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'notification',
            payload: payload.data,
          };
        }
      } else if (raw.type === 'room_joined') {
        const payload = roomJoinedPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          if (!(await this.isRoomMember(payload.data.room.id, userId))) return;
          wsMessage = {
            type: 'room_joined',
            payload: payload.data,
          };
          // Auto-join this socket to the room channel
          for (const client of sockets) {
            await this.joinRoom(client, payload.data.room.id);
          }
        }
      } else if (raw.type === 'room_deleted') {
        const payload = roomDeletedPayloadSchema.safeParse(raw.payload ?? raw);
        if (payload.success) {
          wsMessage = {
            type: 'room_deleted',
            payload: payload.data,
          };
          for (const client of sockets) this.evictRoomSocket(client, payload.data.roomId);
        }
      }

      if (!wsMessage) {
        logger.warn({ rawMessage, userId }, 'Unrecognized user message schema');
        return;
      }

      const wsStrMessage = JSON.stringify(wsMessage);

      for (const client of sockets) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(wsStrMessage);
        }
      }

      logger.debug(
        { userId, clientCount: sockets.size, type: wsMessage.type },
        'Dispatched user message to local subscribers',
      );
    } catch (err) {
      logger.error({ err, userId, rawMessage }, 'Failed to parse user message');
    }
  }

  private handleLegacyGlobalMessage(rawMessage: string): void {
    try {
      const raw = JSON.parse(rawMessage);
      const roomId = raw.roomId;
      if (roomId) {
        this.enqueueRoomMessage(roomId, rawMessage);
      }
    } catch (err) {
      logger.error({ err, rawMessage }, 'Failed to parse legacy global message');
    }
  }

  public async registerClient(ws: AppWebSocket): Promise<void> {
    const userId = ws.user?.id;
    if (!userId) return;

    // 1. Register User-scoped socket mapping
    let userSet = this.userSockets.get(userId);
    if (!userSet) {
      userSet = new Set();
      this.userSockets.set(userId, userSet);
      await redisSub.subscribe(`user:${userId}`);
      logger.debug({ userId }, 'Subscribed to Redis user channel');
    }
    userSet.add(ws);

    // 2. Fetch User Room Memberships and register Room-scoped mappings
    try {
      const memberships = await prisma.orm.public.ChatRoomMember.where({ userId }).select('roomId').all();

      const newChannels: string[] = [];
      let clientRooms = this.socketRooms.get(ws);
      if (!clientRooms) {
        clientRooms = new Set();
        this.socketRooms.set(ws, clientRooms);
      }

      for (const { roomId } of memberships) {
        let roomSet = this.roomSockets.get(roomId);
        if (!roomSet) {
          roomSet = new Set();
          this.roomSockets.set(roomId, roomSet);
          newChannels.push(`room:${roomId}`);
        }
        roomSet.add(ws);
        clientRooms.add(roomId);
      }

      if (newChannels.length > 0) {
        await redisSub.subscribe(...newChannels);
      }

      logger.info(
        { userId, username: ws.user.username, roomCount: memberships.length },
        'Registered client and subscribed to member rooms',
      );
    } catch (dbError) {
      logger.error({ dbError, userId }, 'Failed to load initial room memberships for client');
    }
  }

  public async isRoomMember(roomId: string, userId: string): Promise<boolean> {
    if (!roomId || !userId) {
      return false;
    }

    const member = await prisma.orm.public.ChatRoomMember.where({ roomId, userId }).select('id').first();

    return Boolean(member);
  }

  public async authorizeAndJoinRoom(ws: AppWebSocket, roomId: string): Promise<boolean> {
    const userId = ws.user?.id;
    if (!userId) {
      return false;
    }

    const isMember = await this.isRoomMember(roomId, userId);
    if (!isMember) {
      return false;
    }

    await this.joinRoom(ws, roomId);
    return true;
  }

  public async joinRoom(ws: AppWebSocket, roomId: string): Promise<void> {
    let roomSet = this.roomSockets.get(roomId);
    const needsSubscription = !roomSet;
    if (!roomSet) {
      roomSet = new Set();
      this.roomSockets.set(roomId, roomSet);
    }
    roomSet.add(ws);

    let clientRooms = this.socketRooms.get(ws);
    if (!clientRooms) {
      clientRooms = new Set();
      this.socketRooms.set(ws, clientRooms);
    }
    clientRooms.add(roomId);
    if (needsSubscription) {
      await redisSub.subscribe(`room:${roomId}`);
      logger.debug({ roomId }, 'Subscribed to Redis room channel');
    }
  }

  public async leaveRoom(ws: AppWebSocket, roomId: string): Promise<void> {
    this.socketRooms.get(ws)?.delete(roomId);
    const roomSet = this.roomSockets.get(roomId);
    if (roomSet) {
      roomSet.delete(ws);
      if (roomSet.size === 0) {
        this.roomSockets.delete(roomId);
        await redisSub.unsubscribe(`room:${roomId}`);
        logger.debug({ roomId }, 'Unsubscribed from Redis room channel');
      }
    }
  }

  public isSocketInRoom(ws: AppWebSocket, roomId: string): boolean {
    return this.socketRooms.get(ws)?.has(roomId) ?? false;
  }

  public getSocketRoomIds(ws: AppWebSocket): string[] {
    return Array.from(this.socketRooms.get(ws) ?? []);
  }

  public async publishPresence(
    roomIds: string[],
    userId: string,
    status: 'online' | 'offline',
  ): Promise<void> {
    if (!roomIds.length || !userId) return;

    try {
      const pipeline = redis.pipeline();
      const lastSeenAt = status === 'offline' ? new Date().toISOString() : undefined;

      for (const roomId of roomIds) {
        pipeline.publish(
          `room:${roomId}`,
          JSON.stringify({
            type: 'presence_update',
            payload: {
              userId,
              roomId,
              status,
              ...(lastSeenAt ? { lastSeenAt } : {}),
            },
          }),
        );
      }

      await pipeline.exec();
    } catch (err) {
      logger.warn({ err, userId, status }, 'Failed to publish presence update');
    }
  }

  public async unregisterClient(ws: AppWebSocket): Promise<void> {
    const userId = ws.user?.id;
    const channelsToUnsubscribe: string[] = [];

    // 1. Remove from all joined rooms
    const clientRooms = this.socketRooms.get(ws);
    if (clientRooms) {
      for (const roomId of clientRooms) {
        const roomSet = this.roomSockets.get(roomId);
        if (roomSet) {
          roomSet.delete(ws);
          if (roomSet.size === 0) {
            this.roomSockets.delete(roomId);
            channelsToUnsubscribe.push(`room:${roomId}`);
          }
        }
      }
      clientRooms.clear();
    }

    // 2. Remove from User sockets
    if (userId) {
      const userSet = this.userSockets.get(userId);
      if (userSet) {
        userSet.delete(ws);
        if (userSet.size === 0) {
          this.userSockets.delete(userId);
          channelsToUnsubscribe.push(`user:${userId}`);
        }
      }
    }

    if (channelsToUnsubscribe.length > 0) {
      await redisSub.unsubscribe(...channelsToUnsubscribe);
    }

    logger.info({ userId, username: ws.user?.username }, 'Unregistered client from subscriptions');
  }
}

export const subscriptionManager = new SubscriptionManager();
