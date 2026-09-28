// Settings → Notify — the Worker port of server/src/routes/notify.js.
import { Hono } from 'hono';
import { get, all, run, currentEnv } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isNonNeg, readBody } from '../validate.js';
import * as notify from '../notify.js';
import * as leads from '../leads.js';

const router = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const mailConfigured = () => { try { return !!currentEnv().RESEND_API_KEY; } catch { return false; } };

const pick = async (id) => {
  const r = await get('SELECT * FROM notify_recipients WHERE id = ?', id);
  return r ? { ...r, events: notify.parseEvents(r.events) } : null;
};

router.get('/events', (c) => c.json(notify.EVENTS));

router.get('/settings', async (c) => c.json({
  spend_review_amount: await notify.spendReviewAmount(),
  mail_configured: mailConfigured(),
}));

router.put('/settings', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  if (!isNonNeg(b.spend_review_amount)) throw badReq('The spend review figure must be a number ≥ 0');
  await notify.setSetting('spend_review_amount', b.spend_review_amount, c.get('user').id);
  return c.json({ spend_review_amount: await notify.spendReviewAmount(), mail_configured: mailConfigured() });
});

router.get('/recipients', async (c) => c.json(await notify.recipients()));

function parseRecipient(b) {
  if (!isStr(b.name)) throw badReq('Name is required');
  if (!isStr(b.email) || !EMAIL_RE.test(b.email.trim())) throw badReq('A valid email address is required');
  const events = Array.isArray(b.events) ? b.events.filter((k) => notify.EVENT_KEYS.includes(k)) : [];
  return { name: b.name.trim(), email: b.email.trim().toLowerCase(), events: JSON.stringify(events), active: b.active === false ? 0 : 1 };
}

router.post('/recipients', requireRole('manager'), async (c) => {
  const row = parseRecipient(await readBody(c));
  if (await get('SELECT id FROM notify_recipients WHERE email = ?', row.email)) return c.json({ error: 'That address is already on the list' }, 409);
  const r = await run(
    'INSERT INTO notify_recipients (name, email, events, active, updated_by) VALUES (?, ?, ?, ?, ?)',
    row.name, row.email, row.events, row.active, c.get('user').id
  );
  return c.json(await pick(Number(r.lastInsertRowid)), 201);
});

router.put('/recipients/:id', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await pick(id))) return c.json({ error: 'Not found' }, 404);
  const row = parseRecipient(await readBody(c));
  if (await get('SELECT id FROM notify_recipients WHERE email = ? AND id != ?', row.email, id)) return c.json({ error: 'That address is already on the list' }, 409);
  await run(
    `UPDATE notify_recipients SET name = ?, email = ?, events = ?, active = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`,
    row.name, row.email, row.events, row.active, c.get('user').id, id
  );
  return c.json(await pick(id));
});

router.delete('/recipients/:id', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await pick(id))) return c.json({ error: 'Not found' }, 404);
  await run('DELETE FROM notify_recipients WHERE id = ?', id);
  return c.json({ ok: true });
});

router.get('/log', async (c) => c.json(
  (await all('SELECT * FROM notifications ORDER BY id DESC LIMIT 100')).map((n) => ({ ...n, to_emails: JSON.parse(n.to_emails || '[]') }))
));

router.post('/test', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  const email = String(b?.email || '').trim();
  if (!EMAIL_RE.test(email)) throw badReq('A valid email address is required');
  const user = c.get('user');
  const n = await notify.notify('lead.new', {
    to: [email],
    subject: 'Test from the AragoCor internal system',
    body: `This is a test sent by ${user.full_name}. If you are reading it, notifications reach ${email}.`,
    ref: { type: 'test', id: user.id },
  });
  return c.json(n || { status: 'failed', error: 'Could not raise the test' });
});

router.get('/inbound', requireRole('manager'), async (c) => c.json({ url: notify.link('/api/inbound/lead'), key: await leads.inboundKey() }));
router.post('/inbound/rotate', requireRole('manager'), async (c) => c.json({ url: notify.link('/api/inbound/lead'), key: await leads.rotateInboundKey(c.get('user').id) }));

router.post('/sweep', requireRole('manager'), async (c) => c.json(await notify.sweep()));

export default router;
