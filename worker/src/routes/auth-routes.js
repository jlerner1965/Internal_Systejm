import { Hono } from 'hono';
import { get, run } from '../db.js';
import { verifyPassword, hashPassword, hashIterations, configuredIterations, burnPasswordCheck, passwordProblem, signToken, authRequired, setAuthCookie, clearAuthCookie } from '../auth.js';
import { badReq, isStr, readBody } from '../validate.js';
import { addressBucket, tooMany, recordFailure, clearAttempts, ADDRESS_WINDOW_MS, ADDRESS_MAX, ACCOUNT_WINDOW_MS, ACCOUNT_MAX } from '../login-attempts.js';

const router = new Hono();

// Brute-force back-off (login-attempts.js): at most 8 failed sign-ins per
// address and username in 15 minutes, and 20 per username across every
// address in an hour. The username in the keys is the one the account lookup
// uses — trimmed, any case — so " andrew" or "ANDREW\t" count against the
// same account instead of each starting afresh.
const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role });

router.post('/login', async (c) => {
  const { username, password } = await readBody(c);
  if (!isStr(username) || !isStr(password)) throw badReq('Username and password are required');
  const name = username.trim().toLowerCase();
  const addressKey = `${addressBucket(c.req.header('cf-connecting-ip'))}|${name}`;
  const accountKey = `user|${name}`;
  // The account first: of the two waits it is the longer, so the one to tell.
  if (await tooMany(accountKey, ACCOUNT_WINDOW_MS, ACCOUNT_MAX)) {
    return c.json({ error: 'Too many attempts on this account. Try again in an hour or ask an admin.' }, 429);
  }
  if (await tooMany(addressKey, ADDRESS_WINDOW_MS, ADDRESS_MAX)) {
    return c.json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
  }
  const user = await get('SELECT * FROM users WHERE username = ?', username.trim());
  // Every failure costs the configured rounds: an unknown or inactive name
  // runs them on a dummy, and a wrong password against a hash made with fewer
  // (until its owner next signs in) is topped up to the same, so how long a
  // refusal takes says nothing about which usernames exist.
  let ok = false;
  if (user && user.active) {
    ok = await verifyPassword(password, user.password_hash);
    if (!ok) await burnPasswordCheck(password, configuredIterations() - hashIterations(user.password_hash));
  } else {
    await burnPasswordCheck(password);
  }
  if (!ok) {
    await recordFailure([[addressKey, ADDRESS_WINDOW_MS], [accountKey, ACCOUNT_WINDOW_MS]]);
    return c.json({ error: 'Invalid username or password' }, 401);
  }
  await clearAttempts([addressKey, accountKey]);
  // A hash made with fewer iterations than configured is replaced now, while
  // the password is in hand; only if nobody changed it in the meantime.
  if (hashIterations(user.password_hash) < configuredIterations()) {
    await run('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?', await hashPassword(password), user.id, user.password_hash);
  }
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
  const user = await get('SELECT * FROM users WHERE id = ?', c.get('user').id);
  const problem = passwordProblem(new_password, user.username);
  if (problem) throw badReq(problem);
  if (!(await verifyPassword(current_password, user.password_hash))) {
    return c.json({ error: 'Current password is incorrect' }, 401);
  }
  await run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(new_password), c.get('user').id);
  return c.json({ ok: true });
});

export default router;
