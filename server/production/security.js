import {randomBytes, scrypt, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';

const derive = promisify(scrypt);
export const token = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
export function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}
export async function passwordHash(password) {
  if (
    typeof password !== 'string' ||
    password.length < 12 ||
    password.length > 128
  ) {
    fail(400, 'Use a password between 12 and 128 characters.');
  }
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64, {
    N: 32768,
    maxmem: 64 * 1024 * 1024,
  });
  return `${salt}:${key.toString('hex')}`;
}
export async function passwordMatches(password, hash) {
  if (typeof password !== 'string' || password.length > 128) {
    return false;
  }
  const [salt, encoded] = hash.split(':');
  const key = await derive(password, salt, 64, {
    N: 32768,
    maxmem: 64 * 1024 * 1024,
  });
  return timingSafeEqual(key, Buffer.from(encoded, 'hex'));
}
export async function body(request, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) {
      fail(413, 'Request too large.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export async function json(request) {
  try {
    return JSON.parse((await body(request)).toString());
  } catch (error) {
    if (error.status) {
      throw error;
    }
    fail(400, 'Invalid JSON.');
  }
}
export const uuid = value =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
export function text(value, max, required = false) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (required && !value.trim())
  ) {
    fail(400, 'Invalid or missing text.');
  }
  return value.trim();
}

export function emailAddress(value) {
  const email = text(value, 254, true).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail(400, 'Enter a valid email address.');
  }
  return email;
}
