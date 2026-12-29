import { or } from '@repo/db';
import type { Request, Response } from 'express';
import { prisma } from '@repo/db';
import { toPublicUserRecord } from '../@helpers.js';
import { AppError } from '../../utils/appError.js';

export const searchUsers = async (req: Request, res: Response) => {
  if (!req.user?.id) {
    throw new AppError('Authenticated user is required', 401);
  }

  const query = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^@+/, '') : '';

  if (!query) {
    return res.status(200).json({
      success: true,
      data: { users: [] },
    });
  }

  const users = await prisma.orm.public.User.where((row) =>
    or(row.username.ilike('%' + query + '%'), row.name.ilike('%' + query + '%')),
  )
    .orderBy((row) => row.username.asc())
    .limit(10)
    .all();

  return res.status(200).json({
    success: true,
    data: { users: users.map(toPublicUserRecord) },
  });
};
