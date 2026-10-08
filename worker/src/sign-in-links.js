// Sign-in links (James, 8 Oct 2026): a way back in when a password is
// forgotten, without anyone ever handling the password. Asked for with a
// username or an email, a link goes to the email on that account's profile;
// it signs in once, within 15 minutes, and then the person may choose a new
// password without the old one.
//
// What keeps it safe:
//   - The answer is the same whether or not an account matched, and the mail
//     goes after the answer, so nothing tells which usernames or emails exist.
//   - The link's code is 32 random bytes; only its SHA-256 is kept, so a copy
//     of the database (or a backup) signs nobody in. Using one link ends every
//     other link of that person's.
//   - The code travels in the address's #fragment, which browsers never send
//     to a server, and is spent by a POST from the page, so a mail scanner that
//     opens links cannot use it up.
//   - At most 5 requests per address in 15 minutes, and 3 links per account in
//     an hour, so no one's inbox can be flooded.
//   - The mail log (Settings → Notifications) records that a link went, never
//     the link.
import { get, all, run, batch } from './db.js';
import * as notify from './notify.js';
import { tooMany, recordFailure } from './login-attempts.js';

export const LINK_TTL_MS = 15 * 60 * 1000;
export const REQUEST_WINDOW_MS = 15 * 60 * 1000;
export const REQUESTS_PER_ADDRESS = 5;
export const LINKS_WINDOW_MS = 60 * 60 * 1000;
export const LINKS_PER_ACCOUNT = 3;
// How long after a link sign-in a new password needs no old one.
export const NEW_PASSWORD_WITHIN_S = 15 * 60;
// One email can belong to several accounts (the shared admin and a person's
// own); each gets its own link in the one mail, up to this many.
const MAX_ACCOUNTS = 5;

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const hashOf = async (code) => toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)));

/** Active accounts with an email on their profile, matched by username or by that email. */
async function accountsFor(who) {
  const key = who.trim().toLowerCase();
  const by = key.includes('@') ? 'lower(p.email) = ?' : 'lower(u.username) = ?';
  return all(
    `SELECT u.id, u.username, u.full_name, p.email FROM users u JOIN user_profiles p ON p.user_id = u.id
      WHERE u.active = 1 AND p.email IS NOT NULL AND p.email <> '' AND ${by}
      ORDER BY u.id LIMIT ${MAX_ACCOUNTS}`,
    key
  );
}

/**
 * Make and mail the links for whoever `who` names. Never throws, and returns
 * nothing a caller could pass on: the person asking hears the same either way.
 */
export async function sendLinks(who, nowMs = Date.now()) {
  try {
    const accounts = [];
    for (const a of await accountsFor(who)) {
      const key = `link-user|${a.id}`;
      if (await tooMany(key, LINKS_WINDOW_MS, LINKS_PER_ACCOUNT)) continue;
      await recordFailure([[key, LINKS_WINDOW_MS]]);
      accounts.push(a);
    }
    if (!accounts.length) return;
    const made = [];
    for (const a of accounts) {
      const code = b64url(crypto.getRandomValues(new Uint8Array(32)));
      made.push({ ...a, code, hash: await hashOf(code) });
    }
    await batch(made.map((m) => ({
      sql: 'INSERT INTO login_links (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      params: [m.hash, m.id, nowMs, nowMs + LINK_TTL_MS],
    })));
    const byEmail = new Map();
    for (const m of made) {
      const to = m.email.trim();
      if (!byEmail.has(to.toLowerCase())) byEmail.set(to.toLowerCase(), { to, accounts: [] });
      byEmail.get(to.toLowerCase()).accounts.push(m);
    }
    for (const { to, accounts: mine } of byEmail.values()) {
      const first = String(mine[0].full_name).split(/\s+/)[0];
      const lines = mine.length === 1
        ? [`Sign in as ${mine[0].username}: ${notify.link(`/signin#t=${mine[0].code}`)}`]
        : ['This email is on more than one account. Use the link for the one you want:', ...mine.map((m) => `  ${m.username}: ${notify.link(`/signin#t=${m.code}`)}`)];
      const text = [
        `Hello ${first},`,
        '',
        'Here is your link to sign in to the AragoCor internal system.',
        '',
        ...lines,
        '',
        'It works once, within 15 minutes. Once you are in, you can choose a new password without the old one (the key icon at the foot of the menu).',
        '',
        'If you did not ask for this, you need do nothing: nobody can sign in without the link.',
      ].join('\n');
      const subject = 'Your AragoCor sign-in link';
      const result = await notify.sendMail({ to: [to], subject, text });
      await run(
        `INSERT INTO notifications (event, subject, body, to_emails, status, error, ref_type, ref_id)
         VALUES ('auth.link', ?, ?, ?, ?, ?, 'user', ?)`,
        subject, `A sign-in link for ${mine.map((m) => m.username).join(', ')}, good for 15 minutes. The link itself is not kept.`,
        JSON.stringify([to]), result.status, result.error ?? null, mine[0].id
      );
    }
  } catch (err) {
    console.error('sign-in link failed:', err);
  }
}

/**
 * Spend a link: the account it signs in, or null when the code is unknown,
 * used, expired or its account is no longer active. Every other link of that
 * account's stops working too.
 */
export async function useLink(code, nowMs = Date.now()) {
  const row = await get(
    'UPDATE login_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id',
    nowMs, await hashOf(code), nowMs
  );
  if (!row) return null;
  const user = await get('SELECT id, username, full_name, role, active FROM users WHERE id = ?', row.user_id);
  if (!user || !user.active) return null;
  await run('UPDATE login_links SET used_at = ? WHERE user_id = ? AND used_at IS NULL', nowMs, user.id);
  return user;
}
