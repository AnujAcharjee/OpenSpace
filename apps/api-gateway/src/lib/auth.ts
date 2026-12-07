import { AuthService } from '@repo/auth';
import { env } from '@repo/env';

export * from '@repo/auth';

export const auth = new AuthService({
  jwtSecret: env.JWT_SECRET,
  accessTokenCookieName: env.ACCESS_TOKEN_COOKIE_NAME,
  oidc: {
    jwksUrl: `${env.PRAMAAN_SERVER_URL}/api/.well-known/jwks.json`,
    issuer: env.PRAMAAN_SERVER_URL,
    clientId: env.PRAMAAN_CLIENT_ID,
  },
});

