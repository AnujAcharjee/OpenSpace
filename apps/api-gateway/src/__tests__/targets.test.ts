import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockEnv = vi.hoisted(() => ({
  API_SERVICE_URLS: undefined as string | undefined,
  API_SERVICE_URL: undefined as string | undefined,
  HTTP_SERVICE_URLS: undefined as string | undefined,
  HTTP_SERVICE_URL: undefined as string | undefined,
  WS_SERVICE_URLS: undefined as string | undefined,
  WS_SERVICE_URL: undefined as string | undefined,
}));

vi.mock('../lib/env.js', () => ({
  env: mockEnv,
}));

import { getApiServiceUrls, getWsServiceUrls } from '../proxy/targets.js';

describe('api-gateway targets', () => {
  beforeEach(() => {
    mockEnv.API_SERVICE_URLS = undefined;
    mockEnv.API_SERVICE_URL = undefined;
    mockEnv.HTTP_SERVICE_URLS = undefined;
    mockEnv.HTTP_SERVICE_URL = undefined;
    mockEnv.WS_SERVICE_URLS = undefined;
    mockEnv.WS_SERVICE_URL = undefined;
  });

  it('prefers API_SERVICE_URLS over API_SERVICE_URL and legacy HTTP_SERVICE_*', () => {
    mockEnv.API_SERVICE_URLS = 'http://api-1:3001, http://api-2:3001';
    mockEnv.API_SERVICE_URL = 'http://api-single:3001';
    mockEnv.HTTP_SERVICE_URL = 'http://legacy:3001';

    expect(getApiServiceUrls()).toEqual(['http://api-1:3001', 'http://api-2:3001']);
  });

  it('falls back to API_SERVICE_URL then HTTP_SERVICE_URL', () => {
    mockEnv.API_SERVICE_URL = 'http://api-single:3001';
    expect(getApiServiceUrls()).toEqual(['http://api-single:3001']);

    mockEnv.API_SERVICE_URL = undefined;
    mockEnv.HTTP_SERVICE_URL = 'http://legacy:3001';
    expect(getApiServiceUrls()).toEqual(['http://legacy:3001']);
  });

  it('resolves WS_SERVICE_URLS or WS_SERVICE_URL', () => {
    mockEnv.WS_SERVICE_URL = 'ws://ws-1:3002';
    expect(getWsServiceUrls()).toEqual(['ws://ws-1:3002']);
  });
});
