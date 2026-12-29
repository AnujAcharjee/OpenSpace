import { publishLegacyMessage } from '../../lib/legacyMessagePublish.js';
import type { Request, Response } from 'express';
import type { RemoveRoomMemberRequest as RemoveRoomMemberInput } from '@repo/validation';
import { v4 as uuidv4 } from 'uuid';
import { MessageType, prisma, RoomMemberRole } from '@repo/db';
import { logger } from '../../lib/logger.js';
import { redis } from '../../lib/redis.js';
import { publishMembershipRemoval } from '../../lib/roomMembership.js';
import { toRoomRecord } from '../@helpers.js';
import { AppError } from '../../utils/appError.js';

export const removeRoomMember = async (req: Request, res: Response) => {
  const { id: roomId, memberId } = req.params as RemoveRoomMemberInput['params'];
  const actorUserId = req.user?.id;

  if (!actorUserId) {
    throw new AppError('Authenticated user is required', 401);
  }

  const roomBeforeRemoval = await prisma.orm.public.ChatRoom.whereUnique({ id: roomId })
    .include('creator')
    .include('members', (relation) => relation.include('user'))
    .first();

  if (!roomBeforeRemoval) {
    throw new AppError('Room not found', 404);
  }

  const actorMember = roomBeforeRemoval.members.find((member) => member.userId === actorUserId);
  const isActorSuperAdmin =
    actorMember?.role === RoomMemberRole.OWNER || roomBeforeRemoval.creatorId === actorUserId;
  const isActorAdmin = actorMember?.role === RoomMemberRole.ADMIN;

  if (!isActorSuperAdmin && !isActorAdmin) {
    throw new AppError('Only channel admins or the super admin can remove members', 403);
  }

  const removedMember = roomBeforeRemoval.members.find((member) => member.id === memberId);
  if (!removedMember) {
    throw new AppError('Room member not found', 404);
  }

  if (removedMember.userId === actorUserId) {
    throw new AppError('To leave the channel, please use the leave room option', 400);
  }

  if (removedMember.role === RoomMemberRole.OWNER || roomBeforeRemoval.creatorId === removedMember.userId) {
    throw new AppError('Cannot remove the Super Admin of the channel', 403);
  }

  if (removedMember.role === RoomMemberRole.ADMIN && !isActorSuperAdmin) {
    throw new AppError('Only the Super Admin can remove an Admin', 403);
  }

  const removed = await prisma.orm.public.ChatRoomMember.where({ id: memberId }).deleteFirst();
  if (!removed) throw new AppError('Room member not found', 404);

  const removedUsername = (removedMember.user?.username || removedMember.user?.name || 'A user').replace(
    /^@/,
    '',
  );
  await publishMembershipRemoval({ roomId, removedUserId: removedMember.userId, removedUsername });

  const room = await prisma.orm.public.ChatRoom.whereUnique({ id: roomId })
    .include('creator')
    .include('members', (relation) => relation.include('user'))
    .first();

  if (!room) {
    throw new AppError('Room not found', 404);
  }

  if (removedMember) {
    const systemMessageId = uuidv4();
    const systemMessageText = `@${removedUsername} was removed from the room`;

    try {
      await prisma.orm.public.ChatMessage.create({
        id: systemMessageId,
        roomId,
        userId: removedMember.userId,
        type: MessageType.SYSTEM,
        text: systemMessageText,
        updatedAt: new Date(),
      });
    } catch (dbError) {
      logger.error({ dbError, roomId, memberId }, 'Failed to persist remove member system message');
    }

    try {
      await publishLegacyMessage(
        redis,
        `room:${roomId}`,
        JSON.stringify({
          type: 'chat_message',
          payload: {
            id: systemMessageId,
            sender: removedMember.userId,
            senderUsername: removedUsername,
            senderAvatarUrl: removedMember.user?.avatarUrl ?? null,
            text: systemMessageText,
            roomId,
            type: 'SYSTEM',
            createdAt: new Date().toISOString(),
          },
        }),
      );

      await redis.publish(
        `room:${roomId}`,
        JSON.stringify({
          type: 'room_updated',
          payload: { room: toRoomRecord(room) },
        }),
      );
    } catch (publishError) {
      logger.error({ publishError, roomId, memberId }, 'Room member removed but WS publish failed');
    }
  }

  return res.status(200).json({
    success: true,
    message: 'Member removed successfully',
    data: {
      room: toRoomRecord(room),
      id: memberId,
    },
  });
};
