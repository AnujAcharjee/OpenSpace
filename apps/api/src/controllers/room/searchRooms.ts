import type { Request, Response } from 'express';
import { prisma } from '@repo/db';
import { toRoomRecord } from '../@helpers.js';

export const searchRooms = async (req: Request, res: Response) => {
  const queryName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
  const queryTopic = typeof req.query.topic === 'string' ? req.query.topic.trim() : '';
  const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit ?? '10'), 10) || 10));
  const skip = (page - 1) * limit;

  let matches = prisma.orm.public.ChatRoom.where({ type: 'GROUP', isPrivate: false });
  if (queryName) matches = matches.where((room) => room.name.ilike('%' + queryName + '%'));
  if (queryTopic) {
    matches = matches.where((room, { fns }) =>
      fns.raw`${queryTopic} = ANY(${room.topics})`.returns('pg/bool@1'),
    );
  }
  const [rooms, { count: total }] = await Promise.all([
    matches
      .include('creator')
      .include('members', (members) =>
        members.combine({
          recent: members
            .include('user')
            .orderBy((member) => member.createdAt.asc())
            .limit(10),
          total: members.count(),
        }),
      )
      .orderBy((room) => room.updatedAt.desc())
      .offset(skip)
      .limit(limit)
      .all(),
    matches.aggregate((agg) => ({ count: agg.count() })),
  ]);

  const hasMore = skip + rooms.length < total;

  return res.status(200).json({
    success: true,
    data: {
      rooms: rooms.map((room) =>
        toRoomRecord({ ...room, members: room.members.recent, _count: { members: room.members.total } }),
      ),
      hasMore,
      page,
      total,
    },
  });
};
