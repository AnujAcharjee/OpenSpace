import type { Request, Response } from 'express';
import { AppError } from '../../utils/appError.js';

export const createUser: (req: Request, res: Response) => Promise<never> = async () => {
  throw new AppError('Direct user creation is disabled; sign in via OAuth', 403);
};
