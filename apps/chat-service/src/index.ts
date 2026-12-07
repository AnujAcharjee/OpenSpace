import { env, getAllowedCorsOrigins, initEnv, resolveServicePort } from '@repo/env';

initEnv();

import cors from 'cors';
import express from 'express';
import { logger } from './lib/logger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { chatRouter } from './routes/chat.js';
import { healthRouter } from './routes/health.js';
import { loggingMiddleware } from './middleware/loggingMiddleware.js';
import { attachUserContext } from './middleware/attachUserContext.js';
import { requireGatewaySecret } from './middleware/requireGatewaySecret.js';

import { streamWorker } from './lib/streamWorker.js';

const PORT = resolveServicePort(env.CHAT_SERVICE_URL);

const app = express();
app.use(
  cors({
    origin: getAllowedCorsOrigins(),
    credentials: true,
  }),
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(loggingMiddleware);

app.use(healthRouter);
app.use('/api/v1/chat', requireGatewaySecret, attachUserContext, chatRouter);

app.use(errorHandler);

app.listen(PORT, async () => {
  logger.info(`Chat service running on port ${PORT}`);
  try {
    await streamWorker.start();
  } catch (err) {
    logger.error({ err }, 'Failed to start stream worker');
  }
});
