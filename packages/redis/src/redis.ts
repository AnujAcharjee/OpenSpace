import { Redis, type RedisOptions } from 'ioredis';
import { RedisEventHandlers } from './types.js';

export function createRedisClient(url: string, handlers?: RedisEventHandlers) {
  const options: RedisOptions = {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    connectTimeout: 10_000,
    ...(url.startsWith('rediss://') ? { tls: {} } : {}),
  };

  const redis = new Redis(url, options);

  redis.on('connect', () => handlers?.onConnect?.());
  redis.on('ready', () => handlers?.onReady?.());
  redis.on('close', () => handlers?.onClose?.());
  redis.on('error', (error) => handlers?.onError?.(error));

  return redis;
}

export function redisShutdown(redis: Redis) {
  let isShuttingDown = false;

  const handleShutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    try {
      await redis.quit();
    } catch {
      redis.disconnect();
    }
  };

  process.once('SIGTERM', () => {
    void handleShutdown();
  });
  process.once('SIGINT', () => {
    void handleShutdown();
  });
}
