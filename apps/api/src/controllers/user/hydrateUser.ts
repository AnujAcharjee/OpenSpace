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

  const user = await prisma.orm.public.User.whereUnique({ id: userId })
    .include('memberships', (memberships) =>
      memberships.include('chatRoom', (rooms) =>
        rooms
          .include('creator')
          .include('messages', (messages) =>
            messages
              .include('user')
              .orderBy([(message) => message.createdAt.desc(), (message) => message.id.desc()])
              .limit(1),
          )
          .include('members', (members) =>
            members.combine({
              recent: members
                .include('user')
                .orderBy((member) => member.createdAt.asc())
                .limit(50),
              total: members.count(),
            }),
          ),
      ),
    )
    .first();

  if (!user) {
    throw new AppError('User not found', 404);
  }

  const rooms = user.memberships
    .map((membership) => membership.chatRoom)
    .filter((room): room is NonNullable<typeof room> => Boolean(room))
    .map((room) => {
      const latest = room.messages?.[0];
      const record = toRoomRecord({
        ...room,
        members: room.members.recent,
        _count: { members: room.members.total },
      });
      if (!latest) return { ...record, lastMessage: null };

      const message = toChatMessageRecord(latest);
      return {
        ...record,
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
