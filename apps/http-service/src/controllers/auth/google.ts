import type { Request, Response } from 'express';
import crypto from 'crypto';
import type { ProviderProfile } from '../../lib/auth.js';
import { redis } from '../../lib/redis.js';
import { logger } from '../../lib/logger.js';
import { getAuthCookieOptions, getClearAuthCookieOptions } from '../../utils/cookie.js';
import {
  type AuthMode,
  buildWebAuthUrl,
  ensureUserFromProfile,
  getSingleQueryParam,
  issueSessionAndRedirect,
  loadStoredTransaction,
  parseAuthMode,
} from './authentication.js';

const GOOGLE_TX_COOKIE_NAME = 'google_tx';
const OAUTH_STATE_TTL_SECONDS = 60 * 10;

type StoredGoogleTransaction = {
  state: string;
  codeVerifier: string;
  mode: AuthMode;
};

function getGoogleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri =
    process.env.GOOGLE_CALLBACK_URL?.trim() ||
    `${process.env.API_GATEWAY_URL || 'http://localhost:3005'}/api/v1/auth/google/callback`;

  return { clientId, clientSecret, redirectUri };
}

function getGoogleStateRedisKey(state: string) {
  return `oauth:google:${state}`;
}

/**
 * Initiates Google OAuth 2.0 + PKCE authorization flow.
 */
export const googleAuthentication = async (req: Request, res: Response) => {
  const mode = parseAuthMode(getSingleQueryParam(req.query.mode));
  const { clientId, clientSecret, redirectUri } = getGoogleConfig();

  if (!clientId || !clientSecret) {
    logger.warn('Google OAuth attempted without GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET configured');
    return res.redirect(buildWebAuthUrl(mode, 'Google sign-in is not configured yet.'));
  }

  const state = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

  const txData: StoredGoogleTransaction = {
    state,
    codeVerifier,
    mode,
  };

  logger.debug({ mode, state }, 'Initiating Google OAuth authentication');

  res.cookie(
    GOOGLE_TX_COOKIE_NAME,
    JSON.stringify(txData),
    getAuthCookieOptions(OAUTH_STATE_TTL_SECONDS),
  );

  await redis.set(
    getGoogleStateRedisKey(state),
    JSON.stringify(txData),
    'EX',
    OAUTH_STATE_TTL_SECONDS,
  );

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('prompt', 'select_account');

  return res.redirect(authUrl.toString());
};

/**
 * Handles Google OAuth 2.0 callback, exchanges authorization code,
 * fetches profile, provisions/matches user, and sets session cookie.
 */
export const googleCallBack = async (req: Request, res: Response) => {
  const code = getSingleQueryParam(req.query.code);
  const state = getSingleQueryParam(req.query.state);
  const providerError = getSingleQueryParam(req.query.error);
  const providerErrorDescription = getSingleQueryParam(req.query.error_description);
  const fallbackMode = parseAuthMode(getSingleQueryParam(req.query.mode));

  logger.debug({ hasCode: Boolean(code), hasState: Boolean(state), providerError }, 'Google OAuth callback received');

  if (!state) {
    return res.redirect(buildWebAuthUrl(fallbackMode, 'Missing state parameter'));
  }

  const cookieTx =
    typeof req.cookies?.[GOOGLE_TX_COOKIE_NAME] === 'string'
      ? req.cookies[GOOGLE_TX_COOKIE_NAME]
      : undefined;
  const oauthState = await loadStoredTransaction<StoredGoogleTransaction>(
    getGoogleStateRedisKey(state),
    state,
    cookieTx,
  );
  const mode = oauthState?.mode ?? fallbackMode;

  res.clearCookie(GOOGLE_TX_COOKIE_NAME, getClearAuthCookieOptions());
  await redis.del(getGoogleStateRedisKey(state));

  if (providerError) {
    return res.redirect(buildWebAuthUrl(mode, providerErrorDescription ?? providerError));
  }

  if (!oauthState || oauthState.state !== state) {
    return res.redirect(buildWebAuthUrl(mode, 'Your sign-in session expired. Please try again.'));
  }

  if (!code) {
    return res.redirect(buildWebAuthUrl(mode, 'Missing authorization code'));
  }

  const { clientId, clientSecret, redirectUri } = getGoogleConfig();
  if (!clientId || !clientSecret) {
    return res.redirect(buildWebAuthUrl(mode, 'Google sign-in is not configured yet.'));
  }

  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: oauthState.codeVerifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenResponse.ok) {
      const errBody = await tokenResponse.text();
      logger.error({ status: tokenResponse.status, errBody }, 'Google token exchange failed');
      return res.redirect(buildWebAuthUrl(mode, 'Google authentication failed. Please try again.'));
    }

    const tokens = (await tokenResponse.json()) as { access_token?: string };
    if (!tokens.access_token) {
      return res.redirect(buildWebAuthUrl(mode, 'Google did not return an access token.'));
    }

    const userInfoResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });

    if (!userInfoResponse.ok) {
      const errBody = await userInfoResponse.text();
      logger.error({ status: userInfoResponse.status, errBody }, 'Google userinfo fetch failed');
      return res.redirect(buildWebAuthUrl(mode, 'Failed to fetch your Google profile.'));
    }

    const userInfo = (await userInfoResponse.json()) as ProviderProfile & {
      email_verified?: boolean;
    };

    if (userInfo.email_verified === false) {
      return res.redirect(buildWebAuthUrl(mode, 'Your Google email address is not verified.'));
    }

    const user = await ensureUserFromProfile(userInfo, 'Google');
    return await issueSessionAndRedirect(res, user, 'Google OAuth');
  } catch (error) {
    logger.error({ err: error, state }, 'Google OAuth callback processing failed');
    return res.redirect(buildWebAuthUrl(mode, 'Google authentication failed. Please try again.'));
  }
};
