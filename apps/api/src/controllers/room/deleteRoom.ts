import type { Request, Response } from 'express';
import type { DeleteRoomRequest as DeleteRoomInput } from '@repo/validation';
import { prisma, RoomMemberRole } from '@repo/db';
import { redis } from '../../lib/redis.js';
import { AppError } from '../../utils/appError.js';

export const deleteRoom = async (req: Request, res: Response) => {
  const { id } = req.params as DeleteRoomInput['params'];
  const actorUserId = req.user?.id;

  if (!actorUserId) {
    throw new AppError('Authenticated user is required', 401);
  }

  const room = await prisma.orm.public.ChatRoom.whereUnique({ id }).include('members').first();

  if (!room) {
    throw new AppError('Room not found', 404);
  }

  const actorMember = room.members.find((m) => m.userId === actorUserId);
  const isSuperAdmin = actorMember?.role === RoomMemberRole.OWNER || room.creatorId === actorUserId;

  if (!isSuperAdmin) {
    throw new AppError('Only the Super Admin can delete this channel', 403);
  }

  const memberUserIds = room.members.map((m) => m.userId);

  const removed = await prisma.orm.public.ChatRoom.where({ id }).deleteFirst();
  if (!removed) throw new AppError('Room not found', 404);

  try {
    await redis.del(`room:${id}:members`);

    const deletePayload = JSON.stringify({
      type: 'room_deleted',
      payload: {
        roomId: id,
        roomName: room.name,
      },
    });

    // Notify all room members directly via user channel and room channel
    const pipeline = redis.pipeline();
    for (const memberId of memberUserIds) {
      pipeline.publish(`user:${memberId}`, deletePayload);
    }
    pipeline.publish(`room:${id}`, deletePayload);
    await pipeline.exec();
  } catch {
    // Non-blocking cache and publish
  }

  return res.status(200).json({
    success: true,
    message: 'Room deleted successfully',
    data: { id },
  });
};
