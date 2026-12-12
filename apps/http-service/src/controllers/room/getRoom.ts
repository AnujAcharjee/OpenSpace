import type { Request, Response } from 'express';
import type { GetRoomRequest } from '@repo/validation';
import { prisma } from '@repo/db';
import { toRoomRecord } from '../@helpers.js';
import { AppError } from '../../utils/appError.js';

export const getRoom = async (req: Request, res: Response) => {
  const userId = req.user?.id;
  if (!userId) {
    throw new AppError('Authenticated user is required', 401);
  }

  const { id } = req.params as GetRoomRequest['params'];

  const room = await prisma.chatRoom.findUnique({
    where: { id },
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

  const isPublicGroup = room.type === 'GROUP' && room.isPrivate === false;
  const isMember =
    room.creatorId === userId || room.members.some((member) => member.userId === userId);

  if (!isMember && !isPublicGroup) {
    throw new AppError('Forbidden: You are not a member of this room', 403);
  }

  return res.status(200).json({
    success: true,
    data: { room: toRoomRecord(room) },
  });
};
