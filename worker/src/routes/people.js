// The team and profiles — the Worker port of server/src/routes/people.js.
import { Hono } from 'hono';
import { requireRole } from '../auth.js';
import { badReq, readBody } from '../validate.js';
import * as hub from '../hub.js';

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
router.put('/me', async (c) => c.json(view(await hub.saveProfile(c.get('user').id, parse(await readBody(c))))));

router.put('/:id{[0-9]+}', requireRole('admin'), async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await hub.person(id))) return c.json({ error: 'User not found' }, 404);
  return c.json(view(await hub.saveProfile(id, parse(await readBody(c)))));
});

export default router;
