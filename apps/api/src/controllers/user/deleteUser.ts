import type { Request, Response } from 'express';
import type { DeleteUserRequest as DeleteUserInput } from '@repo/validation';
import { prisma } from '@repo/db';
import { AppError } from '../../utils/appError.js';

export const deleteUser = async (req: Request, res: Response) => {
  const { id } = req.params as DeleteUserInput['params'];

  if (req.user?.id !== id) {
    return res.status(403).json({
      success: false,
      error: "Forbidden: You cannot delete another user's profile",
    });
  }

  const removed = await prisma.orm.public.User.where({ id }).deleteFirst();
  if (!removed) throw new AppError('User not found', 404);

  return res.status(200).json({
    success: true,
    message: 'User deleted successfully',
    data: { id },
  });
};
