// Settings → Notify — the Worker port of server/src/routes/notify.js.
import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isNonNeg, readBody } from '../validate.js';
import * as notify from '../notify.js';
import * as leads from '../leads.js';
import * as keys from '../keys.js';
import { websiteVia } from '../setup.js';

const router = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const pick = async (id) => {
  const r = await get('SELECT * FROM notify_recipients WHERE id = ?', id);
  return r ? { ...r, events: notify.parseEvents(r.events) } : null;
};

router.get('/events', (c) => c.json(notify.EVENTS));

// The figure, and whether mail actually goes out (and from where). Never the key.
const settingsView = async () => ({
  spend_review_amount: await notify.spendReviewAmount(),
  // Finance's blind copy of every document emailed to a customer (WP-2); empty = none.
  document_email_bcc: String((await notify.setting('document_email_bcc')) || ''),
  ...(await notify.mailStatus()),
  ...(await notify.chatStatus()),
});
const BCC_RE = /^[^\s@<>,;"'()[\]\\]+@[^\s@<>,;"'()[\]\\]+\.[^\s@<>,;"'()[\]\\]+$/;

router.get('/settings', async (c) => c.json(await settingsView()));

router.put('/settings', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  if (!b || (!('spend_review_amount' in b) && !('document_email_bcc' in b))) throw badReq('Nothing to change');
  if ('spend_review_amount' in b) {
    if (!isNonNeg(b.spend_review_amount)) throw badReq('The spend review figure must be a number ≥ 0');
    await notify.setSetting('spend_review_amount', b.spend_review_amount, c.get('user').id);
  }
  if ('document_email_bcc' in b) {
    const address = String(b.document_email_bcc ?? '').trim().toLowerCase();
    if (address && !BCC_RE.test(address)) throw badReq('The finance copy needs one email address, or leave it empty');
    if (address) await notify.setSetting('document_email_bcc', address, c.get('user').id);
    else await notify.clearSetting('document_email_bcc', c.get('user').id);
  }
  return c.json(await settingsView());
});

// Connecting mail from the page: the Resend key (write-only — stored, never
// shown again) and the address mail is sent as.
const RESEND_KEY_RE = /^re_[A-Za-z0-9_-]{8,200}$/;
const FROM_RE = /^(?:[^<>@\r\n]{1,80}<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/;

// An admin's: whoever holds the key can read, in that Resend account, every
// mail sent with it, sign-in links included (sign-in-links.js). A manager
// pasting a key of their own could sign in as anyone; an admin can already
// reset anyone's password.
router.put('/mail', requireRole('admin'), async (c) => {
  const b = await readBody(c);
  const key = typeof b.resend_key === 'string' ? b.resend_key.trim() : '';
  const from = typeof b.notify_from === 'string' ? b.notify_from.trim() : '';
  if (!key && !from) throw badReq('Paste the Resend key, or the address to send as');
  if (key && !RESEND_KEY_RE.test(key)) throw badReq('That is not a Resend API key — they start re_ (resend.com → API Keys)');
  if (from && !FROM_RE.test(from)) throw badReq('Send as needs an address, e.g. AragoCor System <system@aragocorminerals.com>');
  if (key) await keys.setKey('resend_api_key', key, c.get('user').id);
  if (from) await notify.setSetting('notify_from', from, c.get('user').id);
  return c.json(await settingsView());
});

router.delete('/mail/key', requireRole('admin'), async (c) => {
  await keys.clearKey('resend_api_key');
  return c.json(await settingsView());
});

// The team's chat channel: its incoming-webhook address (a key) and which events it hears.
// The Team board is switched off (James, 8 Oct 2026), so its posts are no
// longer offered; a channel already set to hear them is still accepted below.
router.get('/chat/events', (c) => c.json([...notify.EVENTS]));

router.put('/chat', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  const user = c.get('user');
  const url = typeof b.webhook_url === 'string' ? b.webhook_url.trim() : '';
  if (url) {
    if (url.length > 1000 || !notify.chatKind(url)) {
      throw badReq('Paste the channel’s incoming-webhook address from Slack, Google Chat, Microsoft Teams or Discord (it starts https://)');
    }
    await keys.setKey('chat_webhook', url, user.id);
  }
  if (Array.isArray(b.events)) {
    const known = [...notify.EVENT_KEYS, ...notify.CHAT_EXTRA.map((e) => e.key)];
    await notify.setSetting('chat_events', JSON.stringify(b.events.filter((k) => known.includes(k))), user.id);
  }
  return c.json(await settingsView());
});

router.delete('/chat/webhook', requireRole('manager'), async (c) => {
  await keys.clearKey('chat_webhook');
  return c.json(await settingsView());
});

router.post('/chat/test', requireRole('manager'), async (c) => {
  const r = await notify.postToChat(`Test from the AragoCor internal system, sent by ${c.get('user').full_name}. Events you ticked on Settings → Notify will arrive here. ${notify.link('/notify')}`);
  if (r.status === 'off') throw badReq('No chat channel is connected yet');
  return c.json(r);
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

router.get('/inbound', requireRole('manager'), async (c) => c.json({ url: notify.link('/api/inbound/lead'), key: await leads.inboundKey(), website_via: await websiteVia() }));
router.post('/inbound/rotate', requireRole('manager'), async (c) => c.json({ url: notify.link('/api/inbound/lead'), key: await leads.rotateInboundKey(c.get('user').id) }));

router.post('/sweep', requireRole('manager'), async (c) => c.json(await notify.sweep()));

export default router;
