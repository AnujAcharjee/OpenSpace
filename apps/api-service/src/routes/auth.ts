import { Router } from 'express';
import { env } from '../lib/env.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { authentication, oauthCallBack } from '../controllers/auth/authentication.js';
import { googleAuthentication, googleCallBack } from '../controllers/auth/google.js';
import { getClearAuthCookieOptions } from '../utils/cookie.js';

export const authRouter: Router = Router();

authRouter.get('/google', asyncHandler(googleAuthentication));
authRouter.get('/google/callback', asyncHandler(googleCallBack));
authRouter.get('/pramaan', asyncHandler(authentication));
authRouter.get('/pramaan/callback', asyncHandler(oauthCallBack));

authRouter.post('/logout', (req, res) => {
  const cookieName = env.ACCESS_TOKEN_COOKIE_NAME;
  res.clearCookie(cookieName, getClearAuthCookieOptions());
  res.status(200).json({ success: true, message: 'Logged out successfully' });
});

authRouter.get('/logout', (req, res) => {
  const cookieName = env.ACCESS_TOKEN_COOKIE_NAME;
  res.clearCookie(cookieName, getClearAuthCookieOptions());
  res.redirect(env.WEB_APP_URL);
});
