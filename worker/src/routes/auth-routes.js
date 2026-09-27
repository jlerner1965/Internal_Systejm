import { Hono } from 'hono';
import { get, run } from '../db.js';
import { verifyPassword, hashPassword, signToken, authRequired, setAuthCookie, clearAuthCookie } from '../auth.js';
import { badReq, isStr, readBody } from '../validate.js';

const router = new Hono();

// Brute-force back-off: at most 8 failed sign-ins per IP and username in 15
// minutes. The count lives in D1: each Worker instance has its own memory, so
// a count kept there reset whenever a request reached a fresh instance and
// never really held anyone back. The username in the key is the one the
// account lookup uses — trimmed, any case — so " andrew" or "ANDREW\t" count
// against the same account instead of each starting afresh.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;

async function tooManyAttempts(key) {
  const row = await get('SELECT count, first_at FROM login_attempts WHERE key = ?', key);
  return !!row && Date.now() - row.first_at <= WINDOW_MS && row.count >= MAX_ATTEMPTS;
}

async function recordFailure(key) {
  const now = Date.now();
  await run('DELETE FROM login_attempts WHERE first_at < ?', now - WINDOW_MS);
  await run(
    `INSERT INTO login_attempts (key, count, first_at) VALUES (?, 1, ?)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN ? - first_at > ? THEN 1 ELSE count + 1 END,
       first_at = CASE WHEN ? - first_at > ? THEN ? ELSE first_at END`,
    key, now, now, WINDOW_MS, now, WINDOW_MS, now
  );
}

const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role });

router.post('/login', async (c) => {
  const { username, password } = await readBody(c);
  if (!isStr(username) || !isStr(password)) throw badReq('Username and password are required');
  const ip = c.req.header('cf-connecting-ip') || 'local';
  const key = `${ip}|${username.trim().toLowerCase()}`;
  if (await tooManyAttempts(key)) {
    return c.json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
  }
  const user = await get('SELECT * FROM users WHERE username = ?', username.trim());
  if (!user || !user.active || !(await verifyPassword(password, user.password_hash))) {
    await recordFailure(key);
    return c.json({ error: 'Invalid username or password' }, 401);
  }
  await run('DELETE FROM login_attempts WHERE key = ?', key);
  setAuthCookie(c, await signToken({ uid: user.id }));
  return c.json(publicUser(user));
});

router.post('/logout', (c) => {
  clearAuthCookie(c);
  return c.json({ ok: true });
});

router.get('/me', authRequired, (c) => c.json(publicUser(c.get('user'))));

router.post('/change-password', authRequired, async (c) => {
  const { current_password, new_password } = await readBody(c);
  if (!isStr(current_password) || !isStr(new_password)) throw badReq('Current and new password are required');
  if (new_password.length < 8) throw badReq('New password must be at least 8 characters');
  const user = await get('SELECT * FROM users WHERE id = ?', c.get('user').id);
  if (!(await verifyPassword(current_password, user.password_hash))) {
    return c.json({ error: 'Current password is incorrect' }, 401);
  }
  await run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(new_password), c.get('user').id);
  return c.json({ ok: true });
});

export default router;
