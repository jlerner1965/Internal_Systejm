import { Hono } from 'hono';
import { get, run } from '../db.js';
import { verifyPassword, hashPassword, hashIterations, configuredIterations, burnPasswordCheck, passwordProblem, signToken, authRequired, setAuthCookie, clearAuthCookie } from '../auth.js';
import { badReq, isStr, readBody } from '../validate.js';
import { addressBucket, tooMany, recordFailure, clearAttempts, ADDRESS_WINDOW_MS, ADDRESS_MAX, ACCOUNT_WINDOW_MS, ACCOUNT_MAX } from '../login-attempts.js';
import { mailStatus } from '../notify.js';
import { sendLinks, useLink, freshFromLink, REQUEST_WINDOW_MS, REQUESTS_PER_ADDRESS } from '../sign-in-links.js';
import * as hub from '../hub.js';
import { mailPeople } from '../notify.js';

const router = new Hono();

// Brute-force back-off (login-attempts.js): at most 8 failed sign-ins per
// address and username in 15 minutes, and 20 per username across every
// address in an hour. The username in the keys is the one the account lookup
// uses — trimmed, any case — so " andrew" or "ANDREW\t" count against the
// same account instead of each starting afresh.
const publicUser = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role });

// Work that should not hold up the answer: mailing a sign-in link. Sent after
// the reply where the runtime allows (so how long the reply takes says nothing
// about whether an account matched), and awaited where it does not (tests).
function afterReply(c, work) {
  let ctx = null;
  try { ctx = c.executionCtx; } catch { ctx = null; }
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(work);
    return Promise.resolve();
  }
  return work;
}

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

// What the sign-in page offers: sign-in links only once mail can be sent.
router.get('/options', async (c) => c.json({ sign_in_links: (await mailStatus()).mail_configured }));

// Forgot the password: a sign-in link to the email on the account's profile
// (sign-in-links.js). The same answer whether or not an account matched.
const LINK_SENT = 'If that matches an account with an email on its profile, a sign-in link is on its way to that email. It works once, within 15 minutes.';
router.post('/link-request', async (c) => {
  const { who } = await readBody(c);
  if (!isStr(who) || who.trim().length > 200) throw badReq('Enter your username or your email');
  if (!(await mailStatus()).mail_configured) {
    return c.json({ error: 'Email sign-in is not set up yet. An admin can set a new password for you on Settings → Users & Access.' }, 503);
  }
  const addressKey = `link|${addressBucket(c.req.header('cf-connecting-ip'))}`;
  if (await tooMany(addressKey, REQUEST_WINDOW_MS, REQUESTS_PER_ADDRESS)) {
    return c.json({ error: 'Too many requests. Try again in 15 minutes.' }, 429);
  }
  await recordFailure([[addressKey, REQUEST_WINDOW_MS]]);
  await afterReply(c, sendLinks(who));
  return c.json({ ok: true, message: LINK_SENT });
});

// The link's page spends the code (a POST, so a mail scanner opening the link
// spends nothing). Wrong codes count against the address like wrong passwords.
router.post('/link', async (c) => {
  const { token } = await readBody(c);
  const addressKey = `link-use|${addressBucket(c.req.header('cf-connecting-ip'))}`;
  if (await tooMany(addressKey, ADDRESS_WINDOW_MS, ADDRESS_MAX)) {
    return c.json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
  }
  const user = isStr(token) && token.length <= 100 ? await useLink(token) : null;
  if (!user) {
    await recordFailure([[addressKey, ADDRESS_WINDOW_MS]]);
    return c.json({ error: 'This sign-in link has been used or has expired. Ask for a new one on the sign-in page.' }, 401);
  }
  // The link proves the mailbox: a lockout from wrong passwords is lifted, as an admin's reset lifts it.
  await clearAttempts([`user|${user.username.trim().toLowerCase()}`, `pwcheck|${user.id}`]);
  setAuthCookie(c, await signToken({ uid: user.id, link: Math.floor(Date.now() / 1000) }));
  return c.json({ ...publicUser(user), new_password_without_current: true });
});

router.post('/logout', (c) => {
  clearAuthCookie(c);
  return c.json({ ok: true });
});

router.get('/me', authRequired, (c) => c.json({ ...publicUser(c.get('user')), new_password_without_current: freshFromLink(c.get('session')) }));

/**
 * Null when `password` is the user's current password; else the answer to
 * give. Wrong ones are counted, so a borrowed session cannot try password
 * after password; on their own count, not the sign-in page's, so wrong
 * sign-ins from anyone cannot stop the owner changing theirs.
 */
export async function wrongCurrentPassword(user, password) {
  const key = `pwcheck|${user.id}`;
  if (await tooMany(key, ACCOUNT_WINDOW_MS, ACCOUNT_MAX)) {
    return { status: 429, body: { error: 'Too many wrong passwords. Try again in an hour, or sign out and use a sign-in link.' } };
  }
  if (!isStr(password) || !(await verifyPassword(password, user.password_hash))) {
    await recordFailure([[key, ACCOUNT_WINDOW_MS]]);
    return { status: 401, body: { error: 'Current password is incorrect' } };
  }
  return null;
}

router.post('/change-password', authRequired, async (c) => {
  const { current_password, new_password } = await readBody(c);
  // Just signed in by an email link: the old password is what was forgotten.
  const fresh = freshFromLink(c.get('session'));
  if (!isStr(new_password) || (!fresh && !isStr(current_password))) throw badReq('Current and new password are required');
  const user = await get('SELECT * FROM users WHERE id = ?', c.get('user').id);
  const problem = passwordProblem(new_password, user.username);
  if (problem) throw badReq(problem);
  if (!fresh) {
    const wrong = await wrongCurrentPassword(user, current_password);
    if (wrong) return c.json(wrong.body, wrong.status);
  }
  await run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(new_password), c.get('user').id);
  // Changed with no old password: the owner hears, in case it was not them.
  if (fresh) {
    const email = (await hub.person(user.id))?.email;
    if (email) {
      await mailPeople('auth.password', [email], {
        subject: 'Your AragoCor password was changed',
        body: `The password for ${user.username} was changed just now, after signing in with an emailed link. If that was not you, tell an admin straight away.`,
        ref: { type: 'user', id: user.id },
      });
    }
  }
  return c.json({ ok: true });
});

export default router;
