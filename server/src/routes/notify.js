// Settings → Notify: who hears about what, the spend figure that earns an
// email, the log of everything raised, and a test send. Everyone may read the
// event list and the log; managers change recipients and settings.
const express = require('express');
const { get, all, run } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isNonNeg } = require('../validate');
const notify = require('../notify');

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const pick = (id) => {
  const r = get('SELECT * FROM notify_recipients WHERE id = ?', id);
  return r ? { ...r, events: notify.parseEvents(r.events) } : null;
};

router.get('/events', (req, res) => res.json(notify.EVENTS));

router.get('/settings', (req, res) => {
  res.json({
    spend_review_amount: notify.spendReviewAmount(),
    // Whether mail actually goes out, so the page can say so.
    mail_configured: !!process.env.RESEND_API_KEY,
  });
});

router.put('/settings', requireRole('manager'), (req, res) => {
  const b = req.body || {};
  if (!isNonNeg(b.spend_review_amount)) return bad(res, 'The spend review figure must be a number ≥ 0');
  notify.setSetting('spend_review_amount', b.spend_review_amount, req.user.id);
  res.json({ spend_review_amount: notify.spendReviewAmount(), mail_configured: !!process.env.RESEND_API_KEY });
});

router.get('/recipients', (req, res) => res.json(notify.recipients()));

function parseRecipient(b, res) {
  if (!isStr(b.name)) return bad(res, 'Name is required');
  if (!isStr(b.email) || !EMAIL_RE.test(b.email.trim())) return bad(res, 'A valid email address is required');
  const events = Array.isArray(b.events) ? b.events.filter((k) => notify.EVENT_KEYS.includes(k)) : [];
  return { name: b.name.trim(), email: b.email.trim().toLowerCase(), events: JSON.stringify(events), active: b.active === false ? 0 : 1 };
}

router.post('/recipients', requireRole('manager'), (req, res) => {
  const row = parseRecipient(req.body || {}, res);
  if (!row) return;
  if (get('SELECT id FROM notify_recipients WHERE email = ?', row.email)) return res.status(409).json({ error: 'That address is already on the list' });
  const r = run(
    'INSERT INTO notify_recipients (name, email, events, active, updated_by) VALUES (?, ?, ?, ?, ?)',
    row.name, row.email, row.events, row.active, req.user.id
  );
  res.status(201).json(pick(Number(r.lastInsertRowid)));
});

router.put('/recipients/:id', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  if (!pick(id)) return res.status(404).json({ error: 'Not found' });
  const row = parseRecipient(req.body || {}, res);
  if (!row) return;
  const clash = get('SELECT id FROM notify_recipients WHERE email = ? AND id != ?', row.email, id);
  if (clash) return res.status(409).json({ error: 'That address is already on the list' });
  run(
    `UPDATE notify_recipients SET name = ?, email = ?, events = ?, active = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`,
    row.name, row.email, row.events, row.active, req.user.id, id
  );
  res.json(pick(id));
});

router.delete('/recipients/:id', requireRole('manager'), (req, res) => {
  const id = Number(req.params.id);
  if (!pick(id)) return res.status(404).json({ error: 'Not found' });
  run('DELETE FROM notify_recipients WHERE id = ?', id);
  res.json({ ok: true });
});

// The last hundred notifications, newest first.
router.get('/log', (req, res) => {
  res.json(all('SELECT * FROM notifications ORDER BY id DESC LIMIT 100').map((n) => ({ ...n, to_emails: JSON.parse(n.to_emails || '[]') })));
});

// A test mail to one address, so the mail setup can be checked without
// waiting for something to happen.
router.post('/test', requireRole('manager'), async (req, res) => {
  const email = String(req.body?.email || '').trim();
  if (!EMAIL_RE.test(email)) return bad(res, 'A valid email address is required');
  // Through the normal path, addressed to this one person.
  const n = await notify.notify('lead.new', {
    to: [email],
    subject: 'Test from the AragoCor internal system',
    body: `This is a test sent by ${req.user.full_name}. If you are reading it, notifications reach ${email}.`,
    ref: { type: 'test', id: req.user.id },
  });
  res.json(n || { status: 'failed', error: 'Could not raise the test' });
});

// The website's way in: the address and key the form posts to (leads.js).
router.get('/inbound', requireRole('manager'), (req, res) => {
  res.json({ url: notify.link('/api/inbound/lead'), key: require('../leads').inboundKey() });
});
router.post('/inbound/rotate', requireRole('manager'), (req, res) => {
  res.json({ url: notify.link('/api/inbound/lead'), key: require('../leads').rotateInboundKey(req.user.id) });
});

// Run the time-based checks now (they also run on a schedule).
router.post('/sweep', requireRole('manager'), async (req, res) => {
  res.json(await notify.sweep());
});

module.exports = router;
