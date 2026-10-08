// Sign-in back-off, counted in D1 (WP-6): instances do not share memory.
// Two counters: per address (an IPv6 address by its /64, since one machine
// has billions of them) and per account across every address, so rotating
// addresses buys nothing. Old rows are pruned by the hourly cron, not on
// every failure (login-attempts.first_at is indexed for it).
import { get, run, batch } from './db.js';

export const ADDRESS_WINDOW_MS = 15 * 60 * 1000;
export const ADDRESS_MAX = 8;
export const ACCOUNT_WINDOW_MS = 60 * 60 * 1000;
export const ACCOUNT_MAX = 20;

/**
 * An IPv4 address as is; an IPv6 address as its /64 block; an IPv4 address
 * written as IPv6 (::ffff:203.0.113.9) as the IPv4 it is. Anything that is not
 * an address (the edge always sends one) counts in a single bucket, so no
 * header value can pose as another key.
 */
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6 = /^[0-9a-f:]+$/i;
export function addressBucket(ip) {
  const raw = String(ip ?? '').trim();
  if (!raw) return 'local';
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(raw);
  const s = mapped ? mapped[1] : raw;
  if (IPV4.test(s)) return s;
  if (!s.includes(':') || !IPV6.test(s) || s.split('::').length > 2) return 'unknown';
  const [head, tail = ''] = s.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, '') || '0').join(':')}::/64`;
}

export async function tooMany(key, windowMs, max) {
  const row = await get('SELECT count, first_at FROM login_attempts WHERE key = ?', key);
  return !!row && Date.now() - row.first_at <= windowMs && row.count >= max;
}

const UPSERT = `INSERT INTO login_attempts (key, count, first_at) VALUES (?, 1, ?)
  ON CONFLICT (key) DO UPDATE SET
    count = CASE WHEN ? - first_at > ? THEN 1 ELSE count + 1 END,
    first_at = CASE WHEN ? - first_at > ? THEN ? ELSE first_at END`;

/** One failure, against each [key, windowMs] given, in one batch. */
export async function recordFailure(keys) {
  const now = Date.now();
  await batch(keys.map(([key, windowMs]) => ({ sql: UPSERT, params: [key, now, now, windowMs, now, windowMs, now] })));
}

export async function clearAttempts(keys) {
  await run(`DELETE FROM login_attempts WHERE key IN (${keys.map(() => '?').join(', ')})`, ...keys);
}

/** Rows older than the longest window: nothing counts them any more. */
export async function pruneLoginAttempts() {
  await run('DELETE FROM login_attempts WHERE first_at < ?', Date.now() - ACCOUNT_WINDOW_MS);
  // Sign-in links that ended over a day ago, likewise (sign-in-links.js).
  await run('DELETE FROM login_links WHERE expires_at < ?', Date.now() - 24 * 3600 * 1000);
}
