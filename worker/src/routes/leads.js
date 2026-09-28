// The company view and what happens with a company — the Worker port of
// server/src/routes/leads.js, mounted beside the customers CRUD.
import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { badReq, isStr, isDate, isId, readBody } from '../validate.js';
import * as leads from '../leads.js';
import * as hub from '../hub.js';

const router = new Hono();

router.get('/sources', (c) => c.json(leads.LEAD_SOURCES));

// What turns into business: win / loss, loss reasons, sources that convert.
router.get('/insights', async (c) => c.json(await leads.salesInsights(c.req.query('days'))));

// Who can own a lead: every active person, for the owner picker.
router.get('/owners', async (c) => c.json(await all('SELECT id, full_name, role FROM users WHERE active = 1 ORDER BY full_name')));

router.get('/:id{[0-9]+}', async (c) => {
  const view = await leads.companyView(Number(c.req.param('id')));
  if (!view) return c.json({ error: 'Company not found' }, 404);
  return c.json(view);
});

router.post('/:id{[0-9]+}/activities', async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await get('SELECT id FROM customers WHERE id = ?', id))) return c.json({ error: 'Company not found' }, 404);
  const b = await readBody(c);
  if (!isStr(b.summary)) throw badReq('Say what happened');
  if (!['call', 'email', 'meeting', 'note'].includes(b.kind)) throw badReq('Kind must be call, email, meeting or note');
  if (b.happened_at != null && !isDate(b.happened_at)) throw badReq('Date must be YYYY-MM-DD');
  const user = c.get('user');
  const made = await leads.addActivity(id, { kind: b.kind, summary: b.summary.trim(), happened_at: b.happened_at }, user.id);
  if (isStr(b.next_step)) {
    if (b.next_step_at != null && b.next_step_at !== '' && !isDate(b.next_step_at)) throw badReq('Next step date must be YYYY-MM-DD');
    const current = (await get('SELECT * FROM lead_details WHERE customer_id = ?', id)) || {};
    await leads.upsertLead(id, { ...current, next_step: b.next_step.trim(), next_step_at: b.next_step_at || null }, user.id);
  }
  await hub.timelineNoted({ customerId: id, text: made.summary, kind: b.kind, author: user });
  return c.json(made, 201);
});

router.delete('/:id{[0-9]+}/activities/:activityId', async (c) => {
  const a = await get('SELECT * FROM customer_activities WHERE id = ? AND customer_id = ?', Number(c.req.param('activityId')), Number(c.req.param('id')));
  if (!a) return c.json({ error: 'Not found' }, 404);
  const user = c.get('user');
  if (a.created_by !== user.id && user.role === 'staff') return c.json({ error: 'Only whoever logged it, or a manager, can remove it' }, 403);
  await run('DELETE FROM customer_activities WHERE id = ?', a.id);
  return c.json({ ok: true });
});

router.post('/:id{[0-9]+}/close', async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await get('SELECT id FROM customers WHERE id = ?', id))) return c.json({ error: 'Company not found' }, 404);
  const b = await readBody(c);
  if (!isStr(b?.reason)) throw badReq('Say why they are not a fit — that is the market intelligence');
  await leads.closeCompany(id, b.reason.trim(), c.get('user').id);
  return c.json(await leads.company(id));
});

router.post('/:id{[0-9]+}/reopen', async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await get('SELECT id FROM customers WHERE id = ?', id))) return c.json({ error: 'Company not found' }, 404);
  await leads.reopenCompany(id, c.get('user').id);
  return c.json(await leads.company(id));
});

router.put('/:id{[0-9]+}/lead', async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await get('SELECT id FROM customers WHERE id = ?', id))) return c.json({ error: 'Company not found' }, 404);
  const b = await readBody(c);
  if (b.owner_id != null && b.owner_id !== '' && !(isId(b.owner_id) && (await get('SELECT id FROM users WHERE id = ?', b.owner_id)))) throw badReq('Unknown owner');
  if (b.next_step_at != null && b.next_step_at !== '' && !isDate(b.next_step_at)) throw badReq('Next step date must be YYYY-MM-DD');
  await leads.upsertLead(id, {
    source: b.source, segment: isStr(b.segment) ? b.segment.trim() : null, owner_id: isId(b.owner_id) ? b.owner_id : null,
    ask: isStr(b.ask) ? b.ask.trim() : null, website: isStr(b.website) ? b.website.trim() : null,
    next_step: isStr(b.next_step) ? b.next_step.trim() : null, next_step_at: b.next_step_at || null,
  }, c.get('user').id);
  return c.json(await leads.company(id));
});

export default router;
