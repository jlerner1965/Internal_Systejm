import { Hono } from 'hono';
import { get, run } from '../db.js';
import { verifyPassword, hashPassword, signToken, authRequired, setAuthCookie, clearAuthCookie } from '../auth.js';
import { badReq, isStr, readBody } from '../validate.js';

const router = new Hono();

// Best-effort brute-force backoff: max 8 failed attempts per ip+username per
// 15 minutes. Per-isolate memory — resets on cold starts, which only ever
// loosens it; the real backstop is the 12h session and 6 known accounts.
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;

function tooManyAttempts(key) {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(key) {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.first > WINDOW_MS) {
    attempts.set(key, { count: 1, first: Date.now() });
  } else {
    entry.count += 1;
  }
}

const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role });

router.post('/login', async (c) => {
  const { username, password } = await readBody(c);
  if (!isStr(username) || !isStr(password)) throw badReq('Username and password are required');
  const ip = c.req.header('cf-connecting-ip') || 'local';
  const key = `${ip}|${username.toLowerCase()}`;
  if (tooManyAttempts(key)) {
    return c.json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
  }
  const user = await get('SELECT * FROM users WHERE username = ?', username.trim());
  if (!user || !user.active || !(await verifyPassword(password, user.password_hash))) {
    recordFailure(key);
    return c.json({ error: 'Invalid username or password' }, 401);
  }
  attempts.delete(key);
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
