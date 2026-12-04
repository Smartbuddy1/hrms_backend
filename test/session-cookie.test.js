import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionCookieOptions } from '../src/config/session-cookie.js';

test('local HTTP and same-site HTTPS retain their cookie policies', () => {
  const local = sessionCookieOptions({});
  assert.deepEqual(local, { httpOnly: true, sameSite: 'lax', secure: false, partitioned: false, path: '/api' });
  assert.deepEqual(sessionCookieOptions({ NODE_ENV: 'production' }), { ...local, secure: true });
  assert.deepEqual(sessionCookieOptions({ SESSION_SECURE: 'true' }), { ...local, secure: true });
});

test('cross-site sessions always require a secure, partitioned HttpOnly cookie', () => {
  assert.deepEqual(sessionCookieOptions({ SESSION_SAME_SITE: 'None', SESSION_SECURE: 'false' }), {
    httpOnly: true, sameSite: 'none', secure: true, partitioned: true, path: '/api',
  });
  assert.throws(() => sessionCookieOptions({ SESSION_SAME_SITE: 'invalid' }), /SESSION_SAME_SITE/);
});
