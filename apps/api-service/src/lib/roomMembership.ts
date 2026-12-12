import type { RoomMemberRemovedPayload } from '@repo/validation';
import { logger } from './logger.js';
import { redis } from './redis.js';

export async function publishMembershipRemoval(payload: RoomMemberRemovedPayload): Promise<void> {
  const { roomId, removedUserId } = payload;
  const event = JSON.stringify({ type: 'room_member_removed', payload });
  const operations = [
    ['cache eviction', redis.srem(`room:${roomId}:members`, removedUserId)],
    ['user notification', redis.publish(`user:${removedUserId}`, event)],
    ['room notification', redis.publish(`room:${roomId}`, event)],
  ] as const;

  await Promise.all(
    operations.map(async ([operation, request]) => {
      try {
        await request;
      } catch (error) {
        logger.warn(
          { error, roomId, removedUserId, operation },
          'Room membership removed but Redis update failed',
        );
      }
    }),
  );
}
