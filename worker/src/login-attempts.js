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

/** An IPv4 address as is; an IPv6 address as its /64 block. */
export function addressBucket(ip) {
  const s = String(ip || 'local').trim();
  if (!s.includes(':')) return s;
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
}
