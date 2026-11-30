import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { execute, rows, transaction } from '../config/db.js';
import { HttpError, mobile } from '../utils/validation.js';
import { hashToken, verifyPassword } from '../services/credentials.js';
import { issueSessionJwt, sessionLifetime } from '../services/session-jwt.js';
import { authenticate, cookieName, cookieOptions, sessionToken } from '../middleware/auth.js';

export const auth = Router();
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  message: { message: 'Too many sign-in attempts. Try again in 15 minutes.' },
});

auth.post('/login', loginLimit, async (req, res) => {
  if (!req.is('application/json')) throw new HttpError(415, 'Send login details as JSON.');
  if (typeof req.body?.mobile !== 'string' || !/^\d{10}$/.test(req.body.mobile)) {
    throw new HttpError(400, 'Enter exactly 10 digits for your mobile number.');
  }
  if (typeof req.body?.password !== 'string' || req.body.password.length < 6 || req.body.password.length > 128) {
    throw new HttpError(400, 'Password must contain between 6 and 128 characters.');
  }
  const [account] = await rows('SELECT id, employee_id, name, role, mobile, password_hash FROM hrms.users WHERE mobile = $1', [
    mobile(req.body?.mobile),
  ]);
  if (!(await verifyPassword(req.body?.password, account?.password_hash)) || !account) {
    throw new HttpError(401, 'Mobile number or password is incorrect.');
  }
  const { password_hash, ...user } = account;
  const oldSession = await sessionToken(req);
  const { token, expiresAt } = await issueSessionJwt(user.id);
  await transaction(async connection => {
    const [current] = await rows('SELECT id FROM hrms.users WHERE id = $1 AND password_hash = $2 FOR UPDATE',
      [user.id, password_hash], connection);
    if (!current) throw new HttpError(401, 'The account changed. Please sign in again.');
    if (oldSession) await execute('DELETE FROM hrms.sessions WHERE token_hash = $1', [oldSession.tokenHash], connection);
    await execute('DELETE FROM hrms.sessions WHERE expires_at <= CURRENT_TIMESTAMP', [], connection);
    await execute('INSERT INTO hrms.sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
      [hashToken(token), user.id, expiresAt], connection);
  });
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionLifetime }).json({ user });
});

auth.get('/me', authenticate, (req, res) => res.json({ user: req.user }));

auth.post('/logout', async (req, res) => {
  const session = await sessionToken(req);
  if (session) await execute('DELETE FROM hrms.sessions WHERE token_hash = $1', [session.tokenHash]);
  res.clearCookie(cookieName, cookieOptions).sendStatus(204);
});
