// The way in for the website — the Worker port of server/src/routes/inbound.js.
// The website proves itself with the token Vercel signs (website-token.js);
// other form tools with the key. Only a signed check is noted (leads.js).
import { Hono } from 'hono';
import * as leads from '../leads.js';
import { verifyWebsiteToken } from '../website-token.js';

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

// How the caller proved itself — 'vercel' or 'key' — or null. A refusal does
// not say which check failed. The website sending the key beside its token is
// 'vercel+key': INTERNAL_LEADS_KEY is still set on Vercel, where any preview
// deployment can read it, and Setup asks for it to go.
async function caller(c, b) {
  const bearer = /^Bearer +(\S+)$/i.exec(c.req.header('Authorization') || '');
  const given = c.req.header('X-Inbound-Key') || c.req.query('key') || b?.key;
  const keyOk = async () => constantEqual(given, await leads.inboundKey());
  if (bearer && (await verifyWebsiteToken(bearer[1]))) return given && (await keyOk()) ? 'vercel+key' : 'vercel';
  return (await keyOk()) ? 'key' : null;
}
const REFUSED = 'Bad or missing inbound key';

router.post('/lead', async (c) => {
  const b = await body(c);
  const via = await caller(c, b);
  if (!via) return c.json({ error: REFUSED }, 401);
  try {
    const { customer, created } = await leads.inboundLead(b || {}, { sourceLabel: String(b?.source || 'website') });
    await leads.noteInboundArrival(via);
    return c.json({ ok: true, id: customer.id, company: customer.name, created }, created ? 201 : 200);
  } catch (err) {
    if (err.status) return c.json({ error: err.message }, err.status);
    throw err;
  }
});

router.post('/check', async (c) => {
  const via = await caller(c, await body(c));
  if (!via) return c.json({ error: REFUSED }, 401);
  await leads.noteInboundCheck(via);
  return c.json({ ok: true, via });
});

export default router;
