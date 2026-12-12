import { describe, it, expect, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

vi.mock('../lib/logger.js', () => ({
  logger: {
    error: vi.fn(),
  },
}));

import { errorHandler } from '../middleware/errorHandler.js';

describe('api-gateway errorHandler', () => {
  it('returns generic 500 message without leaking internal error details', () => {
    const res: Partial<Response> = {};
    res.status = vi.fn().mockReturnValue(res);
    res.json = vi.fn().mockReturnValue(res);

    errorHandler(
      new Error('ECONNREFUSED 10.0.0.5:5432'),
      {} as Request,
      res as Response,
      vi.fn() as NextFunction,
    );

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: 'Internal Server Error',
    });
  });
});
