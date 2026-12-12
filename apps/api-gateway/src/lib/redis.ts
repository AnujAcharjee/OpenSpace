import { env, initEnv } from '@repo/env';

initEnv();

import { createRedisClient, redisShutdown, type RedisClient, type RedisEventHandlers } from '@repo/redis';
import { logger } from './logger.js';

const url = env.REDIS_URL;

const eventHandlers: RedisEventHandlers = {
  onConnect: () => {
    logger.info('Connected to Redis');
  },
  onReady: () => {
    logger.info('Redis client is ready');
  },
  onClose: () => {
    logger.warn('Redis connection closed');
  },
  onError: (error) => {
    logger.error({ error }, 'Redis error');
  },
};

export const redis: RedisClient = createRedisClient(url, eventHandlers);
redisShutdown(redis);
