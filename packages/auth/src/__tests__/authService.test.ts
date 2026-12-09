import { describe, it, expect } from 'vitest';
import { AuthService } from '../index.js';

describe('AuthService', () => {
  const secret = 'test-super-secret-jwt-key-32-chars-min';

  it('throws if jwtSecret is missing', () => {
    expect(() => new AuthService({ jwtSecret: '' })).toThrow('jwtSecret is required');
  });

  it('issues and verifies an access token', async () => {
    const auth = new AuthService({ jwtSecret: secret });
    const token = await auth.issueAccessToken({
      id: 'user-1',
      email: 'alice@example.com',
      username: 'alice',
    });

    const payload = await auth.verifyAccessToken(token);
    expect(payload).not.toBeNull();
    expect(payload?.sub).toBe('user-1');
    expect(payload?.userId).toBe('user-1');
    expect(payload?.email).toBe('alice@example.com');
    expect(payload?.username).toBe('alice');
  });

  it('returns null when verifying an invalid or tampered token', async () => {
    const auth = new AuthService({ jwtSecret: secret });
    expect(await auth.verifyAccessToken('not-a-jwt')).toBeNull();

    const otherAuth = new AuthService({ jwtSecret: 'different-secret-key-32-chars-min!' });
    const foreignToken = await otherAuth.issueAccessToken({
      id: 'user-1',
      email: 'alice@example.com',
      username: 'alice',
    });
    expect(await auth.verifyAccessToken(foreignToken)).toBeNull();
  });

  it('throws on verifyIdToken when OIDC is not configured', async () => {
    const auth = new AuthService({ jwtSecret: secret });
    await expect(auth.verifyIdToken('fake.id.token', 'nonce-1')).rejects.toThrow(
      'OIDC is not configured',
    );
  });

  describe('getAccessTokenCookie', () => {
    it('prefers custom accessTokenCookieName over defaults', () => {
      const auth = new AuthService({
        jwtSecret: secret,
        accessTokenCookieName: 'custom_token',
      });

      const found = auth.getAccessTokenCookie({
        accessToken: 'default-val',
        custom_token: 'custom-val',
      });

      expect(found).toEqual({ cookieName: 'custom_token', accessToken: 'custom-val' });
    });

    it('falls back to default cookie names', () => {
      const auth = new AuthService({ jwtSecret: secret });
      expect(auth.getAccessTokenCookie({ access_token: 'abc' })).toEqual({
        cookieName: 'access_token',
        accessToken: 'abc',
      });
      expect(auth.getAccessTokenCookie({ other: 'xyz' })).toBeNull();
    });
  });

  describe('parseCookies', () => {
    it('parses cookie header with URL-encoded values and equals signs', () => {
      const parsed = AuthService.parseCookies(
        'accessToken=abc%3D123; theme=dark; malformed=%E0%A4%A; empty=; invalidSegment',
      );
      expect(parsed).toEqual({
        accessToken: 'abc=123',
        theme: 'dark',
        malformed: '%E0%A4%A',
        empty: '',
      });
    });

    it('returns empty object when header is undefined or empty', () => {
      expect(AuthService.parseCookies(undefined)).toEqual({});
      expect(AuthService.parseCookies('')).toEqual({});
    });
  });

  describe('extractUser', () => {
    it('extracts user from sub, userId, or id', () => {
      expect(AuthService.extractUser({ sub: 'u1', username: 'alice', email: 'a@b.com' })).toEqual({
        id: 'u1',
        username: 'alice',
        email: 'a@b.com',
      });
      expect(AuthService.extractUser({ userId: 'u2' })).toEqual({ id: 'u2' });
      expect(AuthService.extractUser({ id: 'u3' })).toEqual({ id: 'u3' });
      expect(AuthService.extractUser({})).toBeNull();
    });
  });
});
