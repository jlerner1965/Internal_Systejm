// Google Ads, connected — the Worker port of server/src/routes/ads.js. Two
// routers: `sync`, which the script in the Google Ads account calls with its
// key, mounted before sign-in is required; and the rest, for people signed in.
import { Hono } from 'hono';
import { get } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, readBody, today, addDays } from '../validate.js';
import { recordError } from '../problems.js';
import * as ads from '../ads.js';
import { readCapped } from '../body-cap.js';

const constantEqual = (a, b) => {
  const x = String(a || ''); const y = String(b || '');
  if (!x.length || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
};

// The key on its header only (S9), checked before the body is read; a sync
// of a month's days, terms and clicks comes to well under the cap (S10).
export const MAX_BODY = 4_000_000;
const keyOk = async (c) => constantEqual(c.req.header('X-Ads-Key'), await ads.scriptKey(false));
const refused = (c) => { c.req.raw.body?.cancel().catch(() => {}); return c.json({ error: 'Bad or missing Google Ads script key' }, 401); };

export const sync = new Hono();
sync.get('/', async (c) => ((await keyOk(c)) ? c.json(await ads.pending()) : refused(c)));
sync.post('/', async (c) => {
  if (!(await keyOk(c))) return refused(c);
  const text = await readCapped(c.req, MAX_BODY);
  if (text === null) return c.json({ error: 'Too much at once — send the last 30 days, not the whole account' }, 413);
  let body;
  try { body = JSON.parse(text || '{}'); } catch { body = {}; }
  const stored = await ads.store(body);
  // The months it touched, against their budgets (WP-9): this month and last,
  // since a month before that is history by now (a first sync brings 90
  // days). The sync is stored already; a failure here does not undo it, and
  // is written down like any server error (WP-7), so "Something failed" hears.
  const thisMonth = today().slice(0, 7);
  const lastMonth = addDays(`${thisMonth}-01`, -1).slice(0, 7);
  try {
    await ads.budgetCheck(stored.months.filter((m) => m >= lastMonth));
  } catch (err) {
    console.error('Google Ads budget check failed:', err);
    await recordError({ method: 'POST', path: '/api/ads/sync', message: `The budget check after a sync failed: ${err?.message || err}` });
  }
  return c.json({ ok: stored.ok, message: stored.message });
});

export const router = new Hono();

router.get('/status', async (c) => c.json(await ads.status()));
router.get('/returns', async (c) => c.json(await ads.returns(c.req.query('days'))));
router.get('/search-terms', async (c) => c.json(await ads.searchTerms()));
router.get('/conversions', async (c) => c.json(await ads.recentConversions()));

// The key the script carries, for a manager setting it up.
router.get('/setup', requireRole('manager'), async (c) => c.json({ key: await ads.scriptKey(true), path: '/api/ads/sync' }));
router.post('/setup/rotate', requireRole('manager'), async (c) => c.json({ key: await ads.rotateScriptKey(c.get('user').id), path: '/api/ads/sync' }));

router.post('/conversions/resend', requireRole('manager'), async (c) => c.json({ queued: await ads.resendRecent() }));

router.put('/conversion-names', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  await ads.setConversionNames(b?.names, c.get('user').id);
  return c.json(await ads.status());
});

// A lead qualified by hand — a good call, a real spec, a buyer with budget.
router.post('/qualify/:customerId{[0-9]+}', async (c) => {
  const id = Number(c.req.param('customerId'));
  if (!(await get('SELECT id FROM customers WHERE id = ?', id))) return c.json({ error: 'Company not found' }, 404);
  const made = await ads.milestone(id, 'qualified');
  if (!made) throw badReq('This company did not come from a Google ad click, so there is nothing to report to Google Ads');
  return c.json(made);
});
