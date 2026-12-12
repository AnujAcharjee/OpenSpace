import type { ErrorRequestHandler } from 'express';
import { logger } from '../lib/logger.js';
import { AppError } from '../utils/appError.js';

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  void _req;
  void _next;
  logger.error({ error }, 'Unhandled error occurred');

  const statusCode = error instanceof AppError ? error.statusCode : 500;
  const message = error instanceof AppError ? error.message : 'Internal Server Error';

  res.status(statusCode).json({ success: false, error: message });
};
