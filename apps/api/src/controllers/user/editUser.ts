import { and } from '@repo/db';
import type { Request, Response } from 'express';
import type { EditUserRequest as EditUserInput } from '@repo/validation';
import { prisma, isUniqueViolation } from '@repo/db';
import { toUserRecord } from '../@helpers.js';
import { AppError } from '../../utils/appError.js';

export const editUser = async (req: Request, res: Response) => {
  const data = req.body as EditUserInput['body'];
  const { id } = req.params as EditUserInput['params'];

  if (req.user?.id !== id) {
    return res.status(403).json({
      success: false,
      error: "Forbidden: You cannot modify another user's profile",
    });
  }

  const cleanUsername = data.username !== undefined ? data.username.trim().replace(/^@+/, '') : undefined;

  if (cleanUsername !== undefined) {
    const existingUser = await prisma.orm.public.User.where((row) =>
      and(row.id.neq(id), row.username.eq(cleanUsername)),
    ).first();

    if (existingUser) {
      throw new AppError(`Username @${cleanUsername} is already taken`, 409);
    }
  }

  if (data.email !== undefined) {
    const cleanEmail = data.email.trim().toLowerCase();
    const existingEmail = await prisma.orm.public.User.where((row) =>
      and(row.id.neq(id), row.email.eq(cleanEmail)),
    ).first();

    if (existingEmail) {
      throw new AppError('This email is already in use by another account', 409);
    }
  }

  try {
    const updatedUser = await prisma.orm.public.User.where({ id }).updateFirst({
      ...(data.email !== undefined && { email: data.email.trim().toLowerCase() }),
      ...(cleanUsername !== undefined && { username: cleanUsername }),
      ...(data.name !== undefined && { name: data.name }),
      ...(data.bio !== undefined && { bio: data.bio }),
      ...(data.avatarUrl !== undefined && { avatarUrl: data.avatarUrl }),
      updatedAt: new Date(),
    });
    if (!updatedUser) throw new AppError('User not found', 404);

    return res.status(200).json({
      success: true,
      message: 'User updated successfully',
      data: { user: toUserRecord(updatedUser) },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError('User with this email or username already exists', 409);
    }
    throw error;
  }
};
