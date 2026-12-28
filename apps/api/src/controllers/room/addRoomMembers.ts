import { publishLegacyMessage } from '../../lib/legacyMessagePublish.js';
import type { Request, Response } from 'express';
import type { AddRoomMembersRequest as AddRoomMembersInput } from '@repo/validation';
import crypto from 'crypto';
import { prisma, RoomMemberRole, MessageType } from '@repo/db';
import { redis } from '../../lib/redis.js';
import { toRoomRecord } from '../@helpers.js';
import { AppError } from '../../utils/appError.js';

export const addRoomMembers = async (req: Request, res: Response) => {
  const userId = req.user?.id;
  if (!userId) {
    throw new AppError('Authenticated user is required', 401);
  }

  const { id: roomId } = req.params as AddRoomMembersInput['params'];
  const { usernames } = req.body as AddRoomMembersInput['body'];

  const normalizedUsernames = [
    ...new Set(usernames.map((username) => username.trim().replace(/^@+/, ''))),
  ].filter(Boolean);

  const room = await prisma.chatRoom.findUnique({
    where: { id: roomId },
    include: {
      members: true,
    },
  });

  if (!room) {
    throw new AppError('Room not found', 404);
  }

  if (room.type === 'DIRECT') {
    throw new AppError('Cannot add members to a direct conversation', 400);
  }

  const actorMember = room.members.find((member) => member.userId === userId);
  const canManageMembers =
    room.creatorId === userId ||
    actorMember?.role === RoomMemberRole.OWNER ||
    actorMember?.role === RoomMemberRole.ADMIN;

  if (!canManageMembers) {
    throw new AppError('Only channel admins or the super admin can add members', 403);
  }

  const users = await prisma.user.findMany({
    where: {
      username: { in: normalizedUsernames },
    },
  });

  if (users.length > 0) {
    await prisma.chatRoomMember.createMany({
      data: users.map((user) => ({
        id: crypto.randomUUID(),
        roomId,
        userId: user.id,
        role: RoomMemberRole.MEMBER,
      })),
      skipDuplicates: true,
    });

    try {
      await redis.sadd(`room:${roomId}:members`, ...users.map((u) => u.id));
      await redis.expire(`room:${roomId}:members`, 86400);
    } catch {
      // Non-blocking cache update
    }
  }

  const updatedRoom = await prisma.chatRoom.findUnique({
    where: { id: roomId },
    include: {
      creator: true,
      members: {
        include: {
          user: true,
        },
      },
    },
  });

  if (!updatedRoom) {
    throw new AppError('Room not found', 404);
  }

  const roomRecord = toRoomRecord(updatedRoom);

  try {
    if (users.length > 0) {
      const now = new Date();
      const systemEntries = users.map((user) => {
        const username = user.username || user.name || 'A user';
        return {
          user,
          username,
          systemMessageId: crypto.randomUUID(),
          systemMessageText: `@${username} joined the room`,
        };
      });

      await prisma.chatMessage.createMany({
        data: systemEntries.map((entry) => ({
          id: entry.systemMessageId,
          roomId,
          userId: entry.user.id,
          type: MessageType.SYSTEM,
          text: entry.systemMessageText,
          updatedAt: now,
        })),
      });

      const pipeline = redis.pipeline();
      const createdAtIso = now.toISOString();

      for (const entry of systemEntries) {
        pipeline.publish(
          `user:${entry.user.id}`,
          JSON.stringify({
            type: 'room_joined',
            payload: { room: roomRecord },
          }),
        );
        pipeline.publish(
          `user:${entry.user.id}`,
          JSON.stringify({
            type: 'notification',
            payload: {
              title: 'Added to Room',
              body: `You were added to #${updatedRoom.name}`,
              timestamp: Date.now(),
            },
          }),
        );
        publishLegacyMessage(
          pipeline,
          `room:${roomId}`,
          JSON.stringify({
            type: 'chat_message',
            payload: {
              id: entry.systemMessageId,
              sender: entry.user.id,
              text: entry.systemMessageText,
              roomId,
              createdAt: createdAtIso,
              senderUsername: entry.username,
              senderAvatarUrl: entry.user.avatarUrl ?? null,
              type: 'SYSTEM',
            },
          }),
        );
      }

      pipeline.publish(
        `room:${roomId}`,
        JSON.stringify({
          type: 'room_updated',
          payload: { room: roomRecord },
        }),
      );

      await pipeline.exec();
    } else {
      await redis.publish(
        `room:${roomId}`,
        JSON.stringify({
          type: 'room_updated',
          payload: { room: roomRecord },
        }),
      );
    }
  } catch {
    // Non-blocking notification dispatch
  }

  return res.status(201).json({
    success: true,
    message: 'Members added successfully',
    data: {
      room: roomRecord,
      addedCount: users.length,
    },
  });
};
