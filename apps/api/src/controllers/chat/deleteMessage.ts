import { publishLegacyMessage } from '../../lib/legacyMessagePublish.js';
import type { Request, Response } from 'express';
import type { DeleteMessageInput } from '@repo/validation';
import { prisma } from '@repo/db';
import { logger } from '../../lib/logger.js';
import { redis } from '../../lib/redis.js';

export const deleteMessage = async (req: Request, res: Response) => {
  const { id } = req.params as DeleteMessageInput['params'];
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({
      success: false,
      error: 'Authenticated user is required',
    });
  }

  try {
    const existing = await prisma.orm.public.ChatMessage.whereUnique({ id })
      .select('id', 'roomId', 'userId', 'isDeleted')
      .first();

    if (!existing) {
      return res.status(404).json({
        success: false,
        error: 'Message not found',
      });
    }

    if (existing.userId !== userId) {
      const member = await prisma.orm.public.ChatRoomMember.where({
        roomId: existing.roomId,
        userId,
      }).first();

      if (!member || (member.role !== 'OWNER' && member.role !== 'ADMIN')) {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to delete this message',
        });
      }
    }

    const updated = await prisma.orm.public.ChatMessage.where({ id })
      .select('id', 'roomId')
      .updateFirst({ isDeleted: true, updatedAt: new Date() });
    if (!updated) return res.status(404).json({ success: false, error: 'Message not found' });

    try {
      const roomChannel = `room:${updated.roomId}`;
      await publishLegacyMessage(
        redis,
        roomChannel,
        JSON.stringify({
          type: 'message_deleted',
          payload: {
            messageId: updated.id,
            roomId: updated.roomId,
          },
        }),
      );
    } catch (publishError) {
      logger.error({ publishError, messageId: updated.id }, 'Message deleted but live publish failed');
    }

    return res.status(200).json({
      success: true,
      message: 'Message deleted successfully',
      data: { id: updated.id, roomId: updated.roomId, success: true },
    });
  } catch (error) {
    logger.error({ error, id }, 'Delete message failed');

    return res.status(500).json({
      success: false,
      error: 'Internal Server Error',
    });
  }
};
