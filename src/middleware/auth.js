import { rows } from '../config/db.js';
import { HttpError } from '../utils/validation.js';
import { hashToken } from '../services/credentials.js';
import { verifySessionJwt } from '../services/session-jwt.js';

export const cookieName = 'aarya_hrms_session';
export const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production' || process.env.SESSION_SECURE === 'true',
  path: '/api',
};

export async function sessionToken(req) {
  const cookie = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
  const value = cookie?.slice(cookieName.length + 1);
  const userId = await verifySessionJwt(value);
  return userId ? { tokenHash: hashToken(value), userId } : null;
}

export const isHR = user => user.role === 'HR' || user.role === 'Admin';

export async function authenticate(req, res, next) {
  const session = await sessionToken(req);
  if (session) {
    [req.user] = await rows(`SELECT u.id, u.name, u.mobile, u.role, u.employee_id FROM hrms.sessions s
      JOIN hrms.users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.user_id = $2 AND s.expires_at > CURRENT_TIMESTAMP`,
    [session.tokenHash, session.userId]);
  }
  if (!req.user) throw new HttpError(401, 'Please sign in to continue.');
  next();
}

export function requireHR(req, res, next) {
  if (!isHR(req.user)) throw new HttpError(403, 'This action is restricted to HR.');
  next();
}

export function requireEmployeeAccess(user, employeeId) {
  if (!isHR(user) && user.employee_id !== employeeId) throw new HttpError(403, 'This employee record is restricted.');
}
