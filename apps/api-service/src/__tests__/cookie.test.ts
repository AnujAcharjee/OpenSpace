import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { env } from '../lib/env.js';
import {
  getCookieDomain,
  getCookieSameSite,
  getAuthCookieOptions,
  getClearAuthCookieOptions,
} from '../utils/cookie.js';

vi.mock('../lib/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    WEB_APP_URL: 'http://localhost:3000',
    COOKIE_DOMAIN: undefined,
    COOKIE_SAME_SITE: undefined,
  },
}));

describe('Cookie utils', () => {
  const originalEnv = { ...env };

  beforeEach(() => {
    Object.assign(env, originalEnv);
  });

  afterEach(() => {
    Object.assign(env, originalEnv);
  });

  describe('getCookieDomain', () => {
    it('returns explicit domain with leading dot when COOKIE_DOMAIN is set', () => {
      env.COOKIE_DOMAIN = 'openspace.anujacharjee.com';
      expect(getCookieDomain()).toBe('.openspace.anujacharjee.com');

      env.COOKIE_DOMAIN = '.anujacharjee.com';
      expect(getCookieDomain()).toBe('.anujacharjee.com');
    });

    it('returns undefined for localhost COOKIE_DOMAIN', () => {
      env.COOKIE_DOMAIN = 'localhost';
      expect(getCookieDomain()).toBeUndefined();

      env.COOKIE_DOMAIN = '127.0.0.1';
      expect(getCookieDomain()).toBeUndefined();
    });

    it('infers domain from WEB_APP_URL when COOKIE_DOMAIN is not provided', () => {
      delete env.COOKIE_DOMAIN;
      env.WEB_APP_URL = 'https://openspace.anujacharjee.com';
      expect(getCookieDomain()).toBe('.openspace.anujacharjee.com');
    });

    it('returns undefined when WEB_APP_URL is localhost or an IP', () => {
      delete env.COOKIE_DOMAIN;
      env.WEB_APP_URL = 'http://localhost:3000';
      expect(getCookieDomain()).toBeUndefined();

      env.WEB_APP_URL = 'http://192.168.1.100:3000';
      expect(getCookieDomain()).toBeUndefined();
    });
  });

  describe('getCookieSameSite', () => {
    it('defaults to lax', () => {
      delete env.COOKIE_SAME_SITE;
      expect(getCookieSameSite()).toBe('lax');
    });

    it('respects valid COOKIE_SAME_SITE settings', () => {
      env.COOKIE_SAME_SITE = 'none';
      expect(getCookieSameSite()).toBe('none');

      env.COOKIE_SAME_SITE = 'strict';
      expect(getCookieSameSite()).toBe('strict');
    });
  });

  describe('getAuthCookieOptions', () => {
    it('builds valid cookie options for production', () => {
      env.NODE_ENV = 'production';
      env.COOKIE_DOMAIN = 'openspace.anujacharjee.com';
      const options = getAuthCookieOptions(3600);

      expect(options).toEqual({
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        domain: '.openspace.anujacharjee.com',
        maxAge: 3600000,
      });
    });
  });

  describe('getClearAuthCookieOptions', () => {
    it('matches domain and path for clearing cookies', () => {
      env.COOKIE_DOMAIN = '.openspace.anujacharjee.com';
      const options = getClearAuthCookieOptions();

      expect(options).toEqual({
        path: '/',
        domain: '.openspace.anujacharjee.com',
      });
    });
  });
});
