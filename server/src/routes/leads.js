// The company view and what happens with a company — mounted beside the
// customers CRUD (masters.js) on /api/customers. Anyone signed in may add a
// company, log what happened and mark it not a fit: these are sales steps.
const express = require('express');
const { get, run } = require('../db');
const { bad, isStr, isDate, isId } = require('../validate');
const leads = require('../leads');

const router = express.Router();

const KIND_WORDS = { call: 'call', email: 'email', meeting: 'meeting', note: 'note' };

router.get('/sources', (req, res) => res.json(leads.LEAD_SOURCES));

// What turns into business: win / loss, loss reasons, sources that convert.
router.get('/insights', (req, res) => res.json(leads.salesInsights(req.query.days)));

// Who can own a lead: every active person, for the owner picker.
router.get('/owners', (req, res) => res.json(require('../db').all('SELECT id, full_name, role FROM users WHERE active = 1 ORDER BY full_name')));

router.get('/:id(\\d+)', (req, res) => {
  const view = leads.companyView(Number(req.params.id));
  if (!view) return res.status(404).json({ error: 'Company not found' });
  res.json(view);
});

router.post('/:id(\\d+)/activities', async (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM customers WHERE id = ?', id)) return res.status(404).json({ error: 'Company not found' });
  const b = req.body || {};
  if (!isStr(b.summary)) return bad(res, 'Say what happened');
  if (!['call', 'email', 'meeting', 'note'].includes(b.kind)) return bad(res, 'Kind must be call, email, meeting or note');
  if (b.happened_at != null && !isDate(b.happened_at)) return bad(res, 'Date must be YYYY-MM-DD');
  const made = leads.addActivity(id, { kind: b.kind, summary: b.summary.trim(), happened_at: b.happened_at }, req.user.id);
  // A next step given with the note replaces the company's next step.
  if (isStr(b.next_step)) {
    if (b.next_step_at != null && b.next_step_at !== '' && !isDate(b.next_step_at)) return bad(res, 'Next step date must be YYYY-MM-DD');
    const current = get('SELECT * FROM lead_details WHERE customer_id = ?', id) || {};
    leads.upsertLead(id, { ...current, next_step: b.next_step.trim(), next_step_at: b.next_step_at || null }, req.user.id);
  }
  await require('../hub').timelineNoted({ customerId: id, text: made.summary, kind: KIND_WORDS[b.kind], author: req.user });
  res.status(201).json(made);
});

router.delete('/:id(\\d+)/activities/:activityId', (req, res) => {
  const a = get('SELECT * FROM customer_activities WHERE id = ? AND customer_id = ?', Number(req.params.activityId), Number(req.params.id));
  if (!a) return res.status(404).json({ error: 'Not found' });
  if (a.created_by !== req.user.id && req.user.role === 'staff') return res.status(403).json({ error: 'Only whoever logged it, or a manager, can remove it' });
  run('DELETE FROM customer_activities WHERE id = ?', a.id);
  res.json({ ok: true });
});

router.post('/:id(\\d+)/close', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM customers WHERE id = ?', id)) return res.status(404).json({ error: 'Company not found' });
  const reason = req.body?.reason;
  if (!isStr(reason)) return bad(res, 'Say why they are not a fit — that is the market intelligence');
  leads.closeCompany(id, reason.trim(), req.user.id);
  res.json(leads.company(id));
});

router.post('/:id(\\d+)/reopen', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM customers WHERE id = ?', id)) return res.status(404).json({ error: 'Company not found' });
  leads.reopenCompany(id, req.user.id);
  res.json(leads.company(id));
});

// The lead details on their own, for the edit form.
router.put('/:id(\\d+)/lead', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM customers WHERE id = ?', id)) return res.status(404).json({ error: 'Company not found' });
  const b = req.body || {};
  if (b.owner_id != null && b.owner_id !== '' && !(isId(b.owner_id) && get('SELECT id FROM users WHERE id = ?', b.owner_id))) return bad(res, 'Unknown owner');
  if (b.next_step_at != null && b.next_step_at !== '' && !isDate(b.next_step_at)) return bad(res, 'Next step date must be YYYY-MM-DD');
  leads.upsertLead(id, {
    source: b.source, segment: isStr(b.segment) ? b.segment.trim() : null, owner_id: isId(b.owner_id) ? b.owner_id : null,
    ask: isStr(b.ask) ? b.ask.trim() : null, website: isStr(b.website) ? b.website.trim() : null,
    next_step: isStr(b.next_step) ? b.next_step.trim() : null, next_step_at: b.next_step_at || null,
  }, req.user.id);
  res.json(leads.company(id));
});

module.exports = router;
