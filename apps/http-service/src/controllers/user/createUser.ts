import type { Request, Response } from 'express';
import { AppError } from '../../utils/appError.js';

export const createUser = async (_req: Request, _res: Response) => {
  throw new AppError('Direct user creation is disabled; sign in via OAuth', 403);
};
