import { PramaanClient } from '@anuj304/pramaan';
import { env } from '@repo/env';

export const pramaan = new PramaanClient({
  issuer: env.PRAMAAN_SERVER_URL,
  clientId: env.PRAMAAN_CLIENT_ID,
  clientSecret: env.PRAMAAN_CLIENT_SECRET,
  redirectUri: env.CALLBACK_URL,
});
