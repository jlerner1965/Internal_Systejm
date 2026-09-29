// The way in for the website — the Worker port of server/src/routes/inbound.js.
import { Hono } from 'hono';
import * as leads from '../leads.js';

const router = new Hono();

const constantEqual = (a, b) => {
  const x = String(a || ''); const y = String(b || '');
  if (!x.length || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
};

async function body(c) {
  const type = String(c.req.header('Content-Type') || '').toLowerCase();
  if (type.startsWith('application/x-www-form-urlencoded') || type.startsWith('multipart/form-data')) {
    const form = await c.req.parseBody().catch(() => ({}));
    return Object.fromEntries(Object.entries(form).map(([k, v]) => [k, typeof v === 'string' ? v : '']));
  }
  return c.req.json().catch(() => ({}));
}

router.post('/lead', async (c) => {
  const b = await body(c);
  const given = c.req.header('X-Inbound-Key') || c.req.query('key') || b?.key;
  if (!constantEqual(given, await leads.inboundKey())) return c.json({ error: 'Bad or missing inbound key' }, 401);
  try {
    const { customer, created } = await leads.inboundLead(b || {}, { sourceLabel: String(b?.source || 'website') });
    await leads.noteInboundArrival();
    return c.json({ ok: true, id: customer.id, company: customer.name, created }, created ? 201 : 200);
  } catch (err) {
    if (err.status) return c.json({ error: err.message }, err.status);
    throw err;
  }
});

export default router;
