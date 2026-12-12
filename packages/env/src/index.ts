import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

let isInitialized = false;

export function findWorkspaceRoot(startDir: string = process.cwd()): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    if (
      fs.existsSync(path.join(current, 'pnpm-workspace.yaml')) ||
      fs.existsSync(path.join(current, 'turbo.json'))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return process.cwd();
}

export interface InitEnvOptions {
  target?: 'local' | 'cloud' | string;
  force?: boolean;
}

export function initEnv(options: InitEnvOptions = {}): void {
  if (isInitialized && !options.force) {
    return;
  }

  const rootDir = findWorkspaceRoot();

  // Target precedence: explicit options.target -> process.env.ENV_TARGET -> production fallback
  const isCloudTarget =
    options.target === 'cloud' ||
    process.env.ENV_TARGET === 'cloud' ||
    process.env.NODE_ENV === 'production';

  // 1. If explicit custom ENV_FILE is given (e.g. ENV_FILE=.env.staging)
  if (process.env.ENV_FILE) {
    const customPath = path.isAbsolute(process.env.ENV_FILE)
      ? process.env.ENV_FILE
      : path.join(rootDir, process.env.ENV_FILE);
    if (fs.existsSync(customPath)) {
      dotenv.config({ path: customPath, override: true });
      isInitialized = true;
      return;
    }
  }

  // 2. Base root .env path
  const baseEnvPath = path.join(rootDir, '.env');

  if (isCloudTarget) {
    // Cloud / Production mode (Neon DB & Upstash Redis)
    const prodFiles = [
      '.env.production',
      '.env.prod',
      '.env',
    ];
    for (const file of prodFiles) {
      const rootProdFile = path.join(rootDir, file);
      if (fs.existsSync(rootProdFile)) {
        dotenv.config({ path: rootProdFile, override: true });
        break;
      }
    }
  } else {
    // Local Docker mode (default in dev: localhost:5432 & localhost:6379)
    const devFiles = [
      '.env.dev',
      '.env.development',
      '.env.local',
      '.env.development.local',
    ];

    let loadedDev = false;
    for (const file of devFiles) {
      // Root level override
      const rootDevFile = path.join(rootDir, file);
      if (fs.existsSync(rootDevFile)) {
        dotenv.config({ path: rootDevFile, override: true });
        loadedDev = true;
      }

      // App level override
      const appDevFile = path.resolve(process.cwd(), file);
      if (appDevFile !== rootDevFile && fs.existsSync(appDevFile)) {
        dotenv.config({ path: appDevFile, override: true });
        loadedDev = true;
      }
    }

    // Fallback to base .env or .env.production if no dev file found
    if (!loadedDev) {
      if (fs.existsSync(baseEnvPath)) {
        dotenv.config({ path: baseEnvPath });
      } else {
        const prodPath = path.join(rootDir, '.env.production');
        if (fs.existsSync(prodPath)) {
          dotenv.config({ path: prodPath });
        }
      }
    }
  }

  isInitialized = true;
}

// Auto-initialize with default target on import
initEnv();

export function getEnv(key: string, defaultValue?: string): string {
  const val = process.env[key];
  if (val !== undefined && val !== '') {
    return val;
  }
  if (defaultValue !== undefined) {
    return defaultValue;
  }
  throw new Error(`[@repo/env] Missing required environment variable: ${key}`);
}

export const isDev = () => !isProd();
export const isProd = () => process.env.NODE_ENV === 'production';
export const isCloud = () => process.env.ENV_TARGET === 'cloud' || isProd();
export const isLocal = () => !isCloud();

const nonEmptyString = z.string().trim().min(1);
const optionalNonEmptyString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);
const optionalUrl = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().url().optional(),
);

const serviceEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']),
  PORT: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : Number(value)),
    z.number().int().positive().optional(),
  ),

  REDIS_URL: nonEmptyString,
  GATEWAY_INTERNAL_SECRET: nonEmptyString,
});

const webServiceEnvSchema = serviceEnvSchema.extend({
  JWT_SECRET: nonEmptyString,
  ACCESS_TOKEN_COOKIE_NAME: nonEmptyString,
  PRAMAAN_SERVER_URL: z.string().trim().url(),
  PRAMAAN_CLIENT_ID: nonEmptyString,
  WEB_APP_URL: z.string().trim().url(),
  CORS_ORIGINS: optionalNonEmptyString,
});

const gatewayEnvSchema = webServiceEnvSchema.extend({
  API_GATEWAY_URL: optionalUrl,
  API_SERVICE_URL: optionalUrl,
  API_SERVICE_URLS: optionalNonEmptyString,
  HTTP_SERVICE_URL: optionalUrl,
  HTTP_SERVICE_URLS: optionalNonEmptyString,
  WS_SERVICE_URL: optionalUrl,
  WS_SERVICE_URLS: optionalNonEmptyString,
});

const apiEnvSchema = webServiceEnvSchema.extend({
  DATABASE_URL: nonEmptyString,
  COOKIE_DOMAIN: optionalNonEmptyString,
  COOKIE_SAME_SITE: z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === ''
        ? undefined
        : typeof value === 'string'
          ? value.trim().toLowerCase()
          : value,
    z.enum(['lax', 'strict', 'none']).optional(),
  ),

  PRAMAAN_CLIENT_SECRET: nonEmptyString,
  CALLBACK_URL: z.string().trim().url(),

  GOOGLE_CLIENT_ID: optionalNonEmptyString,
  GOOGLE_CLIENT_SECRET: optionalNonEmptyString,
  GOOGLE_CALLBACK_URL: optionalUrl,

  API_GATEWAY_URL: z.string().trim().url(),
  API_SERVICE_URL: optionalUrl,
  HTTP_SERVICE_URL: optionalUrl,
});

const wsEnvSchema = serviceEnvSchema.extend({
  DATABASE_URL: nonEmptyString,
  WS_SERVICE_URL: optionalUrl,
  INSTANCE_NAME: optionalNonEmptyString,
});

function parseEnv<T extends z.ZodTypeAny>(schema: T, service: string, rawEnv: NodeJS.ProcessEnv): z.output<T> {
  const result = schema.safeParse(rawEnv);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`[@repo/env] Invalid or missing environment variables for ${service}:\n${details}`);
  }
  return result.data;
}

export const parseGatewayEnv = (rawEnv = process.env) => parseEnv(gatewayEnvSchema, 'api-gateway', rawEnv);
export const parseApiEnv = (rawEnv = process.env) => parseEnv(apiEnvSchema, 'api-service', rawEnv);
export const parseWsEnv = (rawEnv = process.env) => parseEnv(wsEnvSchema, 'ws-service', rawEnv);

export function resolveServicePort(port: number | undefined, serviceUrl?: string): number {
  if (port) return port;
  if (serviceUrl) {
    const parsedPort = Number(new URL(serviceUrl).port);
    if (Number.isInteger(parsedPort) && parsedPort > 0) {
      return parsedPort;
    }
  }
  throw new Error('[@repo/env] Missing PORT and unable to derive port from service URL');
}

export function getAllowedCorsOrigins(webAppUrl: string, corsOrigins = ''): string[] {
  const configured = corsOrigins.split(',').map((origin) => origin.trim()).filter(Boolean);
  return Array.from(new Set([webAppUrl, ...configured]));
}
