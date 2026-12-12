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
import { requireGatewaySecret } from './middleware/requireGatewaySecret.js';
import { attachUserContext } from './middleware/attachUserContext.js';

const PORT = resolveServicePort(env.PORT, env.API_SERVICE_URL ?? env.HTTP_SERVICE_URL);

const app = express();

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

app.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
});

app.get('/ready', async (_req: Request, res: Response) => {
  try {
    await Promise.all([redis.ping(), prisma.$queryRaw`SELECT 1`]);
    res.status(200).json({ status: 'ready' });
  } catch (error) {
    logger.error({ error }, 'API service readiness check failed');
    res.status(503).json({ status: 'not_ready' });
  }
});


app.use('/api/v1/auth', requireGatewaySecret, authRouter);
app.use('/api/v1/users', requireGatewaySecret, attachUserContext, userRouter);
app.use('/api/v1/rooms', requireGatewaySecret, attachUserContext, roomRouter);
app.use('/api/v1/chat', requireGatewaySecret, attachUserContext, chatRouter);

app.use(errorHandler);

app.listen(PORT, () => {
  logger.info(`API service running on port: ${PORT}`);
});
