import { v4 as uuidv4 } from 'uuid';
import type { Request, Response } from 'express';
import type { IssueTicketResponse } from '@repo/validation';
import { prisma } from '@repo/db';
import { redis } from '../../lib/redis.js';
import { AppError } from '../../utils/appError.js';

export const issueTicket = async (req: Request, res: Response) => {
  const userId = req.user?.id;
  if (!userId) {
    throw new AppError('Authenticated user is required', 401);
  }

  let username = req.user?.username;
  let email = req.user?.email;

  if (!username || !email) {
    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, email: true },
    });

    if (!dbUser) {
      throw new AppError('Authenticated user not found', 404);
    }

    username = username ?? dbUser.username;
    email = email ?? dbUser.email;
  }

  const ticket = uuidv4();
  await redis.set(
    `ws-ticket:${ticket}`,
    JSON.stringify({ id: userId, username, email }),
    'EX',
    30,
  );

  const response: IssueTicketResponse = { ticket };
  res.status(200).json(response);
};
