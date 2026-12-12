import type { ErrorRequestHandler } from 'express';
import { logger } from '../lib/logger.js';

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  void _req;
  void _next;

  logger.error({ error }, 'Unhandled error occurred');

  res.status(500).json({ success: false, error: 'Internal Server Error' });
};

