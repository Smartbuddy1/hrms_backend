import { randomUUID } from 'node:crypto';
import { SignJWT, errors, jwtVerify } from 'jose';

export const sessionLifetime = 8 * 60 * 60 * 1000;
const issuer = 'aarya-hrms';
const audience = 'aarya-hrms-web';
const algorithm = 'HS256';
let secret;

export function validateJwtConfiguration() {
  if (!/^[a-f\d]{64}$/i.test(process.env.JWT_SECRET ?? '')) {
    throw Object.assign(new Error('JWT_SECRET must be a 32-byte random key encoded as 64 hexadecimal characters.'), { code: 'HRMS_JWT_SECRET' });
  }
  secret = Buffer.from(process.env.JWT_SECRET, 'hex');
}

export async function issueSessionJwt(userId) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + sessionLifetime / 1000;
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: algorithm, typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(String(userId))
    .setJti(randomUUID())
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAt)
    .sign(secret);
  return { token, expiresAt: new Date(expiresAt * 1000) };
}

export async function verifySessionJwt(token) {
  if (!token || token.length > 1024) return null;
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: [algorithm], issuer, audience, typ: 'JWT', maxTokenAge: sessionLifetime / 1000,
      requiredClaims: ['sub', 'exp', 'iat', 'jti'],
    });
    const id = Number(payload.sub);
    return /^\d+$/.test(payload.sub) && Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
  } catch (error) {
    if (error instanceof errors.JOSEError) return null;
    throw error;
  }
}
