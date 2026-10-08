// The team and profiles — the Worker port of server/src/routes/people.js.
import { Hono } from 'hono';
import { requireRole } from '../auth.js';
import { badReq, readBody } from '../validate.js';
import { get } from '../db.js';
import * as hub from '../hub.js';
import { mailPeople } from '../notify.js';
import { freshFromLink } from '../sign-in-links.js';
import { wrongCurrentPassword } from './auth-routes.js';

const router = new Hono();
// One plain address: no quotes, angle brackets, commas, spaces or brackets,
// so a profile can never smuggle a display name or a second address into a
// header (WP-2; "x"<billing@attacker.example> used to pass).
const EMAIL_RE = /^[^\s@<>,;"'()[\]\\]+@[^\s@<>,;"'()[\]\\]+\.[^\s@<>,;"'()[\]\\]+$/;

const view = (p) => p && {
  id: p.id, username: p.username, full_name: p.full_name, role: p.role, email: p.email, phone: p.phone, title: p.title,
  email_mentions: !!p.email_mentions, digest: !!p.digest,
};

function parse(b) {
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  if (email && !EMAIL_RE.test(email)) throw badReq('That is not an email address');
  const text = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  return { email: email || null, phone: text(b.phone, 60), title: text(b.title, 80), email_mentions: b.email_mentions !== false, digest: b.digest !== false };
}

router.get('/', async (c) => c.json((await hub.people()).map(view)));
router.get('/me', async (c) => c.json(view(await hub.person(c.get('user').id))));
// Your email is a way in (a sign-in link goes there), so changing it takes
// your current password, unless you signed in by link a moment ago, and the
// old address is told. Otherwise a borrowed session could point the account
// at another mailbox and keep it.
router.put('/me', async (c) => {
  const b = await readBody(c);
  const next = parse(b);
  const me = c.get('user');
  const before = await hub.person(me.id);
  const was = before?.email || null;
  if ((next.email || null) !== (was ? was.toLowerCase() : null) && !freshFromLink(c.get('session'))) {
    if (typeof b.current_password !== 'string' || !b.current_password) throw badReq('Enter your current password to change your email');
    const wrong = await wrongCurrentPassword(await get('SELECT * FROM users WHERE id = ?', me.id), b.current_password);
    if (wrong) return c.json(wrong.body, wrong.status);
  }
  const saved = await hub.saveProfile(me.id, next);
  if (was && was.toLowerCase() !== (next.email || '')) {
    await mailPeople('auth.email', [was], {
      subject: 'Your AragoCor email was changed',
      body: `The email on the AragoCor account ${me.username} was changed${next.email ? ` to ${next.email}` : ' (taken off)'} just now. If that was not you, tell an admin straight away.`,
      ref: { type: 'user', id: me.id },
    });
  }
  return c.json(view(saved));
});

router.put('/:id{[0-9]+}', requireRole('admin'), async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await hub.person(id))) return c.json({ error: 'User not found' }, 404);
  return c.json(view(await hub.saveProfile(id, parse(await readBody(c)))));
});

export default router;
