import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

export const SESSION_COOKIE = 'ft_session';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt:${salt.toString('base64')}:${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, saltB64, keyB64] = String(stored ?? '').split(':');
  if (scheme !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    Date.now() + SESSION_MS,
  );
  return token;
}

export function destroySession(db, token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function getUserForToken(db, token) {
  if (!token) return null;
  return (
    db
      .prepare(
        `SELECT u.id, u.name, u.email, u.role, u.partner_id
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`,
      )
      .get(token, Date.now()) ?? null
  );
}

export function userCount(db) {
  return db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
}

export function sessionCookie(token, { secure = false } = {}) {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MS / 1000}`,
    secure ? 'Secure' : '',
  ]
    .filter(Boolean)
    .join('; ');
}

export function clearSessionCookie({ secure = false } = {}) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

/** Simple in-memory limiter for failed logins: max `limit` failures per window per key. */
const failures = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const LIMIT = 10;

export function loginBlocked(key) {
  const rec = failures.get(key);
  if (!rec) return false;
  if (Date.now() - rec.start > WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return rec.count >= LIMIT;
}

export function recordLoginFailure(key) {
  const now = Date.now();
  const rec = failures.get(key);
  if (!rec || now - rec.start > WINDOW_MS) failures.set(key, { count: 1, start: now });
  else rec.count += 1;
}

export function clearLoginFailures(key) {
  failures.delete(key);
}
