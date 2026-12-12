import { env } from './env.js';
import { createLogger, type AppLogger } from '@repo/logger';

const isDev = env.NODE_ENV === 'development';
const logLevel = env.NODE_ENV === 'production' ? 'info' : 'debug';

export const logger: AppLogger = createLogger(logLevel, isDev);

