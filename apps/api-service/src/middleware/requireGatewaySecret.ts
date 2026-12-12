import type { NextFunction, Request, Response } from 'express';
import { env } from '../lib/env.js';

const headerName = 'x-gateway-secret';

export const requireGatewaySecret = (req: Request, res: Response, next: NextFunction) => {
  const expected = env.GATEWAY_INTERNAL_SECRET;

  const provided = req.get(headerName)?.trim();
  if (!provided || provided !== expected) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  return next();
};

