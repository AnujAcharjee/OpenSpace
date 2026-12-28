import { publishLegacyMessage } from '../../lib/legacyMessagePublish.js';
import type { Request, Response } from 'express';
import type { LeaveRoomRequest as LeaveRoomInput } from '@repo/validation';
import { v4 as uuidv4 } from 'uuid';
import { MessageType, prisma, RoomMemberRole } from '@repo/db';
import { logger } from '../../lib/logger.js';
import { redis } from '../../lib/redis.js';
import { publishMembershipRemoval } from '../../lib/roomMembership.js';
import { toRoomRecord } from '../@helpers.js';
import { AppError } from '../../utils/appError.js';

export const leaveRoom = async (req: Request, res: Response) => {
  const { id: roomId } = req.params as LeaveRoomInput['params'];
  const userId = req.user?.id;

  if (!userId) {
    throw new AppError('Authenticated user is required', 401);
  }

  const room = await prisma.chatRoom.findUnique({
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

  if (!room) {
    throw new AppError('Room not found', 404);
  }

  const existingMember = room.members.find((member) => member.userId === userId);

  if (!existingMember) {
    throw new AppError('You are not a member of this room', 400);
  }

  // Super Admin protection: cannot leave if other members remain without transferring Super Admin
  const isSuperAdmin = existingMember.role === RoomMemberRole.OWNER || room.creatorId === userId;
  const otherMembers = room.members.filter((member) => member.userId !== userId);

  if (isSuperAdmin && otherMembers.length > 0) {
    throw new AppError(
      'You are the Super Admin of this channel. You cannot leave without assigning another Super Admin first, or you must delete the channel.',
      400,
    );
  }

  // Delete the membership
  await prisma.chatRoomMember.delete({
    where: { id: existingMember.id },
  });

  const username = (existingMember.user?.username || existingMember.user?.name || 'A user').replace(/^@/, '');
  await publishMembershipRemoval({ roomId, removedUserId: userId, removedUsername: username });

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

  const systemMessageId = uuidv4();
  const systemMessageText = `@${username} left the room`;

  try {
    await prisma.chatMessage.create({
      data: {
        id: systemMessageId,
        roomId,
        userId,
        type: MessageType.SYSTEM,
        text: systemMessageText,
        updatedAt: new Date(),
      },
    });
  } catch (dbError) {
    logger.error({ dbError, roomId, userId }, 'Failed to persist leave room system message');
  }

  try {
    await publishLegacyMessage(
      redis,
      `room:${roomId}`,
      JSON.stringify({
        type: 'chat_message',
        payload: {
          id: systemMessageId,
          sender: userId,
          senderUsername: username,
          senderAvatarUrl: existingMember.user?.avatarUrl ?? null,
          text: systemMessageText,
          roomId,
          type: 'SYSTEM',
          createdAt: new Date().toISOString(),
        },
      }),
    );

    if (updatedRoom) {
      await redis.publish(
        `room:${roomId}`,
        JSON.stringify({
          type: 'room_updated',
          payload: { room: toRoomRecord(updatedRoom) },
        }),
      );
    }
  } catch (publishError) {
    logger.error({ publishError, roomId, userId }, 'Leave room WS publish failed');
  }

  return res.status(200).json({
    success: true,
    message: 'Successfully left the room',
    data: {
      room: updatedRoom ? toRoomRecord(updatedRoom) : null,
      roomId,
      userId,
    },
  });
};
