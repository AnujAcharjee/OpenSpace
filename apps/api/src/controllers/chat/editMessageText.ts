import { publishLegacyMessage } from '../../lib/legacyMessagePublish.js';
import type { Request, Response } from 'express';
import type { EditMessageTextInput } from '@repo/validation';
import { prisma } from '@repo/db';
import { isUserInRoom, toChatMessageRecord } from '../@helpers.js';
import { logger } from '../../lib/logger.js';
import { redis } from '../../lib/redis.js';

export const editMessageText = async (req: Request, res: Response) => {
  const { id } = req.params as EditMessageTextInput['params'];
  const { text } = req.body as EditMessageTextInput['body'];
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({
      success: false,
      error: 'Authenticated user is required',
    });
  }

  try {
    const existing = await prisma.chatMessage.findUnique({
      where: { id },
      select: {
        id: true,
        roomId: true,
        userId: true,
        isDeleted: true,
      },
    });

    if (!existing || existing.isDeleted) {
      return res.status(404).json({
        success: false,
        error: 'Message not found',
      });
    }

    if (existing.userId !== userId) {
      return res.status(403).json({
        success: false,
        error: 'You can only edit your own messages',
      });
    }

    const isMember = await isUserInRoom(existing.roomId, userId);
    if (!isMember) {
      return res.status(403).json({
        success: false,
        error: 'You are no longer a member of this room',
      });
    }

    const updated = await prisma.chatMessage.update({
      where: { id },
      data: {
        text,
        updatedAt: new Date(),
      },
      include: {
        user: true,
        parent: {
          include: {
            user: true,
          },
        },
      },
    });

    const messageRecord = toChatMessageRecord(updated);

    try {
      await publishLegacyMessage(
        redis,
        `room:${messageRecord.roomId}`,
        JSON.stringify({
          type: 'message_updated',
          payload: {
            id: messageRecord.id,
            sender: messageRecord.userId,
            text: messageRecord.text,
            attachments: messageRecord.attachments,
            roomId: messageRecord.roomId,
            parentId: messageRecord.parentId,
            parent: messageRecord.parent,
            createdAt: messageRecord.createdAt,
            updatedAt: messageRecord.updatedAt,
            senderUsername: messageRecord.senderUsername,
            senderAvatarUrl: messageRecord.senderAvatarUrl,
            type: messageRecord.type,
          },
        }),
      );
    } catch (publishError) {
      logger.error({ publishError, messageId: messageRecord.id }, 'Message updated but live publish failed');
    }

    return res.status(200).json({
      success: true,
      message: 'Message updated successfully',
      data: { message: messageRecord },
    });
  } catch (error) {
    logger.error({ error, id, userId }, 'Edit message text failed');

    return res.status(500).json({
      success: false,
      error: 'Internal Server Error',
    });
  }
};
