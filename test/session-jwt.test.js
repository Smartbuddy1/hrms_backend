import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { SignJWT } from 'jose';
import { issueSessionJwt, validateJwtConfiguration, verifySessionJwt } from '../src/services/session-jwt.js';

test('JWTs require a valid signed session and have no password or contact claims', async () => {
  const key = randomBytes(32);
  process.env.JWT_SECRET = key.toString('hex');
  validateJwtConfiguration();
  const { token, expiresAt } = await issueSessionJwt(17);
  const [header, payload, signature] = token.split('.');
  assert.equal(await verifySessionJwt(token), 17);
  assert(expiresAt.getTime() > Date.now());
  assert.deepEqual(Object.keys(JSON.parse(Buffer.from(payload, 'base64url'))).sort(), ['aud', 'exp', 'iat', 'iss', 'jti', 'sub']);
  assert.equal(await verifySessionJwt(header + '.' + payload + '.' + (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1)), null);
  assert.equal(await verifySessionJwt(randomBytes(32).toString('hex')), null);
  const now = Math.floor(Date.now() / 1000);
  const expired = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject('17').setIssuer('aarya-hrms').setAudience('aarya-hrms-web').setJti('test-only')
    .setIssuedAt(now - 90).setExpirationTime(now - 30).sign(key);
  assert.equal(await verifySessionJwt(expired), null);
});
