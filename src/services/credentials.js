import { createHash, randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { invalid } from '../utils/validation.js';

const scrypt = promisify(derive);

export function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) {
    invalid('Password must be between 10 and 128 characters.');
  }
  return value;
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(validatePassword(password), salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || password.length > 128) return false;
  const [salt, key] = (stored || `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':');
  const actual = await scrypt(password, Buffer.from(salt, 'hex'), 64);
  return timingSafeEqual(actual, Buffer.from(key, 'hex')) && Boolean(stored);
}

export const hashToken = token => createHash('sha256').update(token).digest();
