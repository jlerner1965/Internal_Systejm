// Google Analytics through the Google script — the Worker port of
// server/src/routes/ga4.js: `push`, which the script at script.google.com
// calls with its key, mounted before sign-in is required. The page's own
// routes, the script's key among them, are on /api/marketing/ga.
import { Hono } from 'hono';
import * as ga4 from '../ga4.js';

// Four reports of a few hundred rows each come to well under this.
export const MAX_BODY = 4_000_000;

const constantEqual = (a, b) => {
  const x = String(a || ''); const y = String(b || '');
  if (!x.length || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
};

/**
 * The body as text, read to MAX_BODY at most — or null past it. Counted as it
 * arrives: a body sent in pieces has no length to go by, and reading it whole
 * first would hold all of it in memory.
 */
async function capped(req) {
  if (Number(req.header('Content-Length')) > MAX_BODY) return null;
  if (!req.raw.body) return '';
  const reader = req.raw.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

const keyOk = async (c) => constantEqual(c.req.header('X-GA-Key'), await ga4.scriptKey(false));
const refused = (c) => c.json({ error: 'Bad or missing Google Analytics script key' }, 401);

export const push = new Hono();
push.get('/', async (c) => ((await keyOk(c)) ? c.json(await ga4.pushRequest()) : refused(c)));
push.post('/', async (c) => {
  if (!(await keyOk(c))) return refused(c);
  const text = await capped(c.req);
  if (text === null) return c.json({ error: 'Too much at once — four reports are a few hundred rows' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return c.json({ error: 'Send the reports as JSON' }, 400); }
  return c.json(await ga4.receive(body));
});
