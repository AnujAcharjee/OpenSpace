import { getAllowedCorsOrigins, resolveServicePort } from '@repo/env';
import { env } from './lib/env.js';

import cors from 'cors';
import express from 'express';

import { logger } from './lib/logger.js';
import { redis } from './lib/redis.js';
import { requestId } from './middleware/requestId.js';
import { loggingMiddleware } from './middleware/loggingMiddleware.js';
import { errorHandler } from './middleware/errorHandler.js';
import { rateLimit } from './middleware/rateLimit.js';
import { authenticateRequest } from './middleware/authenticateRequest.js';
import { createServiceProxy } from './proxy/createServiceProxy.js';
import { roundRobin, startReadinessPoller } from './proxy/roundRobin.js';
import { createWsUpgradeHandler } from './proxy/wsUpgradeHandler.js';
import { getApiServiceUrls, getWsServiceUrls } from './proxy/targets.js';

const PORT = resolveServicePort(env.PORT, env.API_GATEWAY_URL);
const allowedOrigins = getAllowedCorsOrigins(env.WEB_APP_URL, env.CORS_ORIGINS);
const internalSecret = env.GATEWAY_INTERNAL_SECRET;

const apiServiceUrls = getApiServiceUrls();
const wsServiceUrls = (() => {
  try {
    return getWsServiceUrls();
  } catch {
    return [];
  }
})();

const apiPicker = roundRobin(apiServiceUrls);
const wsPicker = wsServiceUrls.length ? roundRobin(wsServiceUrls) : null;

const app = express();

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(requestId);
app.use(loggingMiddleware);

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.get(
  '/api/v1/health',
  createServiceProxy({ urls: apiServiceUrls, picker: apiPicker, targetPath: '/health' }),
);

app.get('/ready', async (_req, res) => {
  try {
    await redis.ping();
    res.status(200).json({ status: 'ready' });
  } catch (error) {
    logger.error({ error }, 'Gateway readiness check failed');
    res.status(503).json({ status: 'not_ready' });
  }
});

app.use(
  '/api/v1/auth',
  rateLimit({ windowMs: 60_000, max: 120, bucket: 'auth', failOpen: false }),
  createServiceProxy({ urls: apiServiceUrls, picker: apiPicker, internalSecret }),
);

app.use(
  '/api/v1/users',
  rateLimit({ windowMs: 60_000, max: 300, bucket: 'users', failOpen: true }),
  authenticateRequest,
  createServiceProxy({ urls: apiServiceUrls, picker: apiPicker, internalSecret }),
);

app.use(
  '/api/v1/rooms',
  rateLimit({ windowMs: 60_000, max: 300, bucket: 'rooms', failOpen: true }),
  authenticateRequest,
  createServiceProxy({ urls: apiServiceUrls, picker: apiPicker, internalSecret }),
);

app.use(
  '/api/v1/chat',
  rateLimit({ windowMs: 60_000, max: 600, bucket: 'chat', failOpen: true }),
  authenticateRequest,
  createServiceProxy({ urls: apiServiceUrls, picker: apiPicker, internalSecret }),
);

app.use(errorHandler);

const server = app.listen(PORT, () => {
  logger.info(
    {
      port: PORT,
      apiServiceUrls,
      wsServiceUrls: wsServiceUrls.length ? wsServiceUrls : undefined,
      webOrigin: allowedOrigins,
      internalSecret: Boolean(internalSecret),
    },
    'API Gateway started',
  );
});

if (wsPicker) {
  const wsProxy = createServiceProxy({
    urls: wsServiceUrls,
    picker: wsPicker,
    internalSecret,
    ws: true,
  });
  server.on(
    'upgrade',
    createWsUpgradeHandler({
      allowedOrigins,
      wsProxy,
    }),
  );
}

const stopReadinessPoller = startReadinessPoller(
  wsPicker ? [apiPicker, wsPicker] : [apiPicker],
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    stopReadinessPoller();
  });
}
