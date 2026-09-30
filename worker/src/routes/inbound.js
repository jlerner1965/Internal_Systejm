// The way in for the website — the Worker port of server/src/routes/inbound.js.
// The website proves itself with the token Vercel signs (website-token.js);
// other form tools with the key. Only a signed check is noted (leads.js).
import { Hono } from 'hono';
import * as leads from '../leads.js';
import { verifyWebsiteToken } from '../website-token.js';
import { readCapped } from '../body-cap.js';

// A form is a few fields and a message; the key is on the header, never in
// the body or the URL, so the caller is known before a byte of body is read.
export const MAX_BODY = 64 * 1024;

const router = new Hono();

const constantEqual = (a, b) => {
  const x = String(a || ''); const y = String(b || '');
  if (!x.length || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
};

// The body, once the caller is known: JSON, or a plain form post. Past the
// cap it is null.
async function body(c) {
  const text = await readCapped(c.req, MAX_BODY);
  if (text === null) return null;
  const type = String(c.req.header('Content-Type') || '').toLowerCase();
  if (type.startsWith('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  if (type.startsWith('multipart/form-data')) {
    // Rebuilt from the text already read, so the cap holds for this shape too.
    const form = await new Request('https://form.local/', { method: 'POST', headers: { 'Content-Type': c.req.header('Content-Type') }, body: text })
      .formData().catch(() => null);
    return form ? Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : ''])) : {};
  }
  try { return JSON.parse(text || '{}'); } catch { return {}; }
}

// How the caller proved itself — 'vercel' or 'key' — or null. A refusal does
// not say which check failed. The key travels on the X-Inbound-Key header
// only (S9): never in the URL, where it lands in logs, nor in the body, which
// is not read until the caller is known. The website sending the key beside
// its token is 'vercel+key': INTERNAL_LEADS_KEY is still set on Vercel, where
// any preview deployment can read it, and Setup asks for it to go.
async function caller(c) {
  const bearer = /^Bearer +(\S+)$/i.exec(c.req.header('Authorization') || '');
  const given = c.req.header('X-Inbound-Key');
  const keyOk = async () => constantEqual(given, await leads.inboundKey());
  if (bearer && (await verifyWebsiteToken(bearer[1]))) return given && (await keyOk()) ? 'vercel+key' : 'vercel';
  return (await keyOk()) ? 'key' : null;
}
const REFUSED = 'Bad or missing inbound key';
// An unknown caller's body is never read: told to go, with the stream let go
// of, so the runtime does not wait for the rest of it.
const refuse = (c) => { c.req.raw.body?.cancel().catch(() => {}); return c.json({ error: REFUSED }, 401); };

router.post('/lead', async (c) => {
  const via = await caller(c);
  if (!via) return refuse(c);
  const b = await body(c);
  if (b === null) return c.json({ error: 'Too much for a form — 64 KB at most' }, 413);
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
  const via = await caller(c);
  if (!via) return refuse(c);
  await leads.noteInboundCheck(via);
  return c.json({ ok: true, via });
});

export default router;
