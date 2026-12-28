import type { Request, Response } from 'express';
import { prisma } from '@repo/db';
import { toChatMessageRecord, toRoomRecord, toUserRecord } from '../@helpers.js';
import { AppError } from '../../utils/appError.js';

export const hydrateUser = async (req: Request, res: Response) => {
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized',
    });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      memberships: {
        include: {
          chatRoom: {
            include: {
              creator: true,
              messages: {
                take: 1,
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                include: { user: true },
              },
              _count: {
                select: {
                  members: true,
                },
              },
              members: {
                take: 50,
                orderBy: {
                  createdAt: 'asc',
                },
                include: {
                  user: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!user) {
    throw new AppError('User not found', 404);
  }

  const rooms = user.memberships
    .map((membership) => membership.chatRoom)
    .filter((room): room is NonNullable<typeof room> => Boolean(room))
    .map((room) => {
      const latest = room.messages?.[0];
      if (!latest) return { ...toRoomRecord(room), lastMessage: null };

      const message = toChatMessageRecord(latest);
      return {
        ...toRoomRecord(room),
        lastMessage: {
          id: message.id,
          roomId: message.roomId,
          sender: message.userId,
          senderUsername: message.senderUsername,
          createdAt: message.createdAt,
          isDeleted: message.isDeleted,
          text: message.isDeleted ? undefined : message.text,
          attachments: message.isDeleted ? undefined : message.attachments,
        },
      };
    });

  return res.status(200).json({
    success: true,
    data: {
      user: toUserRecord(user),
      rooms,
    },
  });
};
