import { publishLegacyMessage } from '../../lib/legacyMessagePublish.js';
import type { Request, Response } from 'express';
import type { CreateMessageInput } from '@repo/validation';
import { createHash } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { prisma, MessageType } from '@repo/db';
import { isUserInRoom, toChatMessageRecord } from '../@helpers.js';
import { logger } from '../../lib/logger.js';
import { redis } from '../../lib/redis.js';

const messageRelations = { user: true, parent: { include: { user: true } } } as const;

export const createMessage = async (req: Request, res: Response) => {
  const { text, attachments, roomId, parentId, type, clientMessageId } =
    req.body as CreateMessageInput['body'];
  const sender = req.user?.id;

  if (!sender) {
    return res.status(401).json({
      success: false,
      error: 'Authenticated user is required',
    });
  }

  try {
    const isRoomMember = await isUserInRoom(roomId, sender);

    if (!isRoomMember) {
      return res.status(403).json({
        success: false,
        error: 'You are no longer a member of this room',
      });
    }

    const messageId = uuidv4();
    let validParentId: string | null = null;

    if (parentId && typeof parentId === 'string') {
      const parentMessage = await prisma.chatMessage.findUnique({
        where: { id: parentId },
        select: { id: true, roomId: true },
      });
      if (parentMessage && parentMessage.roomId === roomId) {
        validParentId = parentMessage.id;
      }
    }

    const messageType = type ?? MessageType.TEXT;
    const requestFingerprint =
      clientMessageId ?
        createHash('sha256')
          .update(JSON.stringify([text ?? '', attachments ?? null, parentId ?? null, messageType]))
          .digest('hex')
      : undefined;

    const created = await prisma.chatMessage
      .create({
        data: {
          id: messageId,
          userId: sender,
          roomId,
          text: text ?? '',
          attachments: attachments ? JSON.parse(attachments) : null,
          parentId: validParentId,
          type: messageType,
          clientMessageId,
          requestFingerprint,
          updatedAt: new Date(),
        },
        include: messageRelations,
      })
      .catch(async (error: unknown) => {
        if (!clientMessageId || !(error instanceof Error) || !('code' in error) || error.code !== 'P2002') {
          throw error;
        }

        const existing = await prisma.chatMessage.findUnique({
          where: { roomId_userId_clientMessageId: { roomId, userId: sender, clientMessageId } },
          include: messageRelations,
        });
        if (!existing) throw error;

        if (existing.requestFingerprint !== requestFingerprint) {
          res
            .status(409)
            .json({ success: false, error: 'Client message id was already used for different content' });
        } else {
          res.status(200).json({
            success: true,
            data: { message: toChatMessageRecord(existing) },
          });
        }
        return null;
      });
    if (!created) return;

    const messageRecord = toChatMessageRecord(created);

    try {
      const roomChannel = `room:${messageRecord.roomId}`;
      await publishLegacyMessage(
        redis,
        roomChannel,
        JSON.stringify({
          type: 'chat_message',
          payload: {
            id: messageRecord.id,
            sender: messageRecord.userId,
            text: messageRecord.text,
            attachments: messageRecord.attachments,
            roomId: messageRecord.roomId,
            parentId: messageRecord.parentId,
            parent: messageRecord.parent,
            createdAt: messageRecord.createdAt,
            senderUsername: messageRecord.senderUsername,
            senderAvatarUrl: messageRecord.senderAvatarUrl,
            type: messageRecord.type,
          },
        }),
      );
    } catch (publishError) {
      logger.error({ publishError, messageId: messageRecord.id }, 'Message created but live publish failed');
    }

    return res.status(201).json({
      success: true,
      message: 'Message created successfully',
      data: { message: messageRecord },
    });
  } catch (error) {
    logger.error({ error }, 'Create message failed');

    return res.status(500).json({
      success: false,
      error: 'Internal Server Error',
    });
  }
};
