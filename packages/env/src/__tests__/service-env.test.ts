import { describe, expect, it } from 'vitest';
import { parseApiEnv, parseWsEnv } from '../index.js';

const infrastructure = {
  NODE_ENV: 'production',
  REDIS_URL: 'redis://redis:6379',
  GATEWAY_INTERNAL_SECRET: 'test-gateway-secret',
};

const web = {
  ...infrastructure,
  JWT_SECRET: 'test-session-secret',
  ACCESS_TOKEN_COOKIE_NAME: 'accessToken',
  PRAMAAN_SERVER_URL: 'https://identity.example.test',
  PRAMAAN_CLIENT_ID: 'openspace-test',
  WEB_APP_URL: 'https://openspace.example.test',
};

const database = { DATABASE_URL: 'postgresql://postgres:password@postgres/openspace' };

describe('service environment', () => {
  it('starts the WebSocket service with datastore and internal gateway credentials', () => {
    const env = parseWsEnv({ ...infrastructure, ...database, WEB_APP_URL: web.WEB_APP_URL, PORT: '3002' });
    expect(env.PORT).toBe(3002);
    expect(env).not.toHaveProperty('JWT_SECRET');
    expect(env.WEB_APP_URL).toBe(web.WEB_APP_URL);
  });

  it('requires the API to supply its database and OAuth callback settings', () => {
    const env = {
      ...web,
      ...database,
      PRAMAAN_CLIENT_SECRET: 'test-oauth-secret',
      CALLBACK_URL: 'https://api.example.test/api/v1/auth/pramaan/callback',
      API_GATEWAY_URL: 'https://api.example.test',
    };
    expect(parseApiEnv(env).CALLBACK_URL).toBe(env.CALLBACK_URL);
    expect(() => parseApiEnv({ ...env, CALLBACK_URL: '' })).toThrow('CALLBACK_URL');
    expect(() => parseWsEnv(infrastructure)).toThrow('DATABASE_URL');
  });
});
