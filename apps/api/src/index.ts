import { getAllowedCorsOrigins, resolveServicePort } from '@repo/env';
import { env } from './lib/env.js';

import cors from 'cors';
import cookieParser from 'cookie-parser';
import express, { type Request, type Response } from 'express';
import { prisma } from '@repo/db';
import { roomRouter } from './routes/room.js';
import { logger } from './lib/logger.js';
import { redis } from './lib/redis.js';
import { errorHandler } from './middleware/errorHandler.js';
import { userRouter } from './routes/user.js';
import { loggingMiddleware } from './middleware/loggingMiddleware.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { authenticateRequest } from './middleware/authenticateRequest.js';
import { rateLimit } from './middleware/rateLimit.js';
import { requestId } from './middleware/requestId.js';

const PORT = resolveServicePort(env.PORT, env.API_GATEWAY_URL);

const app = express();
// Production deployments expose the API only through one Caddy proxy.
app.set('trust proxy', env.NODE_ENV === 'production' ? 1 : false);
app.use(requestId);

app.use(
  cors({
    origin: getAllowedCorsOrigins(env.WEB_APP_URL, env.CORS_ORIGINS),
    credentials: true,
  }),
);

app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(loggingMiddleware);

app.get(['/health', '/api/v1/health'], (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
});

app.get('/ready', async (_req: Request, res: Response) => {
  try {
    await Promise.all([
      redis.ping(),
      prisma.query(prisma.raw.sql`SELECT 1 AS ok`.returnsRow({ ok: 'pg/int4@1' }).build()),
    ]);
    res.status(200).json({ status: 'ready' });
  } catch (error) {
    logger.error({ error }, 'API service readiness check failed');
    res.status(503).json({ status: 'not_ready' });
  }
});

app.use(
  '/api/v1/auth',
  rateLimit({ windowMs: 60_000, max: 120, bucket: 'auth', failOpen: false }),
  authRouter,
);
app.use(
  '/api/v1/users',
  rateLimit({ windowMs: 60_000, max: 300, bucket: 'users' }),
  authenticateRequest,
  userRouter,
);
app.use(
  '/api/v1/rooms',
  rateLimit({ windowMs: 60_000, max: 300, bucket: 'rooms' }),
  authenticateRequest,
  roomRouter,
);
app.use(
  '/api/v1/chat',
  rateLimit({ windowMs: 60_000, max: 600, bucket: 'chat' }),
  authenticateRequest,
  chatRouter,
);

app.use(errorHandler);

app.listen(PORT, () => {
  logger.info(`API service running on port: ${PORT}`);
});
