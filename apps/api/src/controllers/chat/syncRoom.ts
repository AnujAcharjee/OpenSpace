import { and } from '@repo/db';
import type { Request, Response } from 'express';
import { prisma, type TransactionClient } from '@repo/db';
import { toChatMessageRecord } from '../@helpers.js';
import { serializeRoomEvents } from '../../lib/roomEvents.js';
import { AppError } from '../../utils/appError.js';

const isolationLevel = 'RepeatableRead';
const maxSequence = 9_223_372_036_854_775_807n;

function parseCursor(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,19}$/.test(value)) {
    throw new AppError('Invalid room cursor', 400);
  }
  const sequence = BigInt(value);
  if (sequence > maxSequence) throw new AppError('Invalid room cursor', 400);
  return sequence;
}

async function authorizedRoom(tx: TransactionClient, req: Request) {
  const userId = req.user?.id;
  if (!userId) throw new AppError('Authenticated user is required', 401);
  const roomId = req.params.roomId as string;
  const membership = await tx.orm.public.ChatRoomMember.where({ roomId, userId })
    .include('chatRoom', (relation) => relation.select('id', 'eventSequence', 'replayWatermark'))
    .first();
  if (!membership?.chatRoom) throw new AppError('You are no longer a member of this room', 403);
  return membership.chatRoom;
}

export async function getRoomEvents(req: Request, res: Response) {
  const after = parseCursor(req.query.after);
  const requestedThrough = req.query.through === undefined ? undefined : parseCursor(req.query.through);
  const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new AppError('Invalid page size', 400);

  const data = await prisma.transaction(
    async (tx) => {
      const room = await authorizedRoom(tx, req);
      const through = requestedThrough ?? room.eventSequence;
      if (after < room.replayWatermark || after > room.eventSequence || through > room.eventSequence) {
        return { resetRequired: true } as const;
      }
      if (through < after) throw new AppError('Invalid replay range', 400);
      const rows = await tx.orm.public.RoomEvent.where((row) =>
        and(row.roomId.eq(room.id), row.sequence.gt(after), row.sequence.lte(through)),
      )
        .orderBy((row) => row.sequence.asc())
        .limit(limit)
        .all();
      const next = rows.at(-1)?.sequence ?? after;
      return {
        events: await serializeRoomEvents(tx, rows),
        through: through.toString(),
        after: next.toString(),
      };
    },
    { isolationLevel },
  );
  return res.status('resetRequired' in data ? 409 : 200).json({ success: !('resetRequired' in data), data });
}

export async function getRoomSnapshot(req: Request, res: Response) {
  const data = await prisma.transaction(
    async (tx) => {
      const room = await authorizedRoom(tx, req);
      const rows = await tx.orm.public.ChatMessage.where({ roomId: room.id, isDeleted: false })
        .include('user')
        .include('parent', (relation) => relation.include('user'))
        .orderBy([(row) => row.createdAt.desc(), (row) => row.id.desc()])
        .limit(100)
        .all();
      return { cursor: room.eventSequence.toString(), messages: rows.reverse().map(toChatMessageRecord) };
    },
    { isolationLevel },
  );
  return res.status(200).json({ success: true, data });
}
