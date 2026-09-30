// Marketing: the website's monthly figures from Google Analytics, and Google
// Ads campaigns with their monthly results — typed in each month (the schema
// says why not the APIs). Marketing keeps these records, so staff may add and
// edit them; deleting one is a manager's call, as it is everywhere else.
// Mirrors server/src/routes/marketing.js.
import { Hono } from 'hono';
import { get, all } from '../db.js';
import { crudRouter } from './masters.js';
import { requireRole } from '../auth.js';
import * as ga4 from '../ga4.js';
import * as keys from '../keys.js';
import * as ads from '../ads.js';
import { badReq, isStr, isNum, isNonNeg, isDate, isMonth, isId, sqlNow, parseLink, readBody, today, addDays, startOfBusinessDay } from '../validate.js';

const blank = (v) => v === undefined || v === null || v === '';
const isCount = (v) => Number.isInteger(v) && v >= 0;

// An optional web address: its href when present and valid, null when blank.
function optionalLink(value, label) {
  if (blank(value)) return null;
  const url = parseLink(value);
  if (!url) throw badReq(`${label} must be a web address, starting https://`);
  if (url.username || url.password) throw badReq(`Take the login out of the ${label.toLowerCase()} — never store a password`);
  return url.href;
}

// ---- website reports (Google Analytics) ------------------------------------
const WEB_COUNTS = [['users', 'Users'], ['sessions', 'Sessions'], ['views', 'Views'], ['key_events', 'Key events']];

export const webReports = crudRouter({
  table: 'web_reports',
  listSql: `SELECT w.*, u.full_name AS updated_by_name, d.title AS document_title, d.file_format AS document_format
              FROM web_reports w
              LEFT JOIN users u ON u.id = w.updated_by
              LEFT JOIN documents d ON d.id = w.document_id
             ORDER BY w.month DESC`,
  conflict: 'That month already has a report — edit it instead',
  writeRole: 'staff',
  deleteRole: 'manager',
  async parse(b, c) {
    if (!isMonth(b.month)) throw badReq('Month is required (YYYY-MM)');
    for (const [key, label] of WEB_COUNTS) {
      if (!blank(b[key]) && !isCount(b[key])) throw badReq(`${label} must be a whole number ≥ 0`);
    }
    if (!blank(b.engagement_rate) && !(isNum(b.engagement_rate) && b.engagement_rate >= 0 && b.engagement_rate <= 100)) {
      throw badReq('Engagement rate is a percentage between 0 and 100');
    }
    const reportUrl = optionalLink(b.report_url, 'Report link');
    if (!blank(b.document_id) && !(isId(b.document_id) && (await get('SELECT id FROM documents WHERE id = ?', b.document_id)))) {
      throw badReq('That report file is not in Documents');
    }
    const row = {
      month: b.month,
      engagement_rate: blank(b.engagement_rate) ? null : b.engagement_rate,
      top_sources: b.top_sources?.trim(),
      notes: b.notes?.trim(),
      report_url: reportUrl,
      document_id: blank(b.document_id) ? null : b.document_id,
      updated_by: c.get('user').id,
      updated_at: sqlNow(),
    };
    for (const [key] of WEB_COUNTS) row[key] = blank(b[key]) ? null : b[key];
    return row;
  },
});

// ---- Google Ads campaigns --------------------------------------------------
const CAMPAIGN_STATUSES = ['planned', 'active', 'paused', 'ended'];

export const campaigns = crudRouter({
  table: 'ad_campaigns',
  // Totals across every month reported, and the latest month, so the list
  // answers "what has this campaign cost and brought in" without a second call.
  listSql: `SELECT c.*, u.full_name AS updated_by_name,
                   (SELECT COUNT(*) FROM ad_results r WHERE r.campaign_id = c.id) AS months_reported,
                   (SELECT MAX(month) FROM ad_results r WHERE r.campaign_id = c.id) AS last_month,
                   (SELECT IFNULL(SUM(cost), 0) FROM ad_results r WHERE r.campaign_id = c.id) AS total_cost,
                   (SELECT IFNULL(SUM(clicks), 0) FROM ad_results r WHERE r.campaign_id = c.id) AS total_clicks,
                   (SELECT IFNULL(SUM(conversions), 0) FROM ad_results r WHERE r.campaign_id = c.id) AS total_conversions
              FROM ad_campaigns c
              LEFT JOIN users u ON u.id = c.updated_by
             ORDER BY CASE c.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END,
                      c.name COLLATE NOCASE`,
  conflict: 'A campaign with that name already exists',
  writeRole: 'staff',
  deleteRole: 'manager',
  parse(b, c) {
    if (!isStr(b.name)) throw badReq('Campaign name is required');
    if (!CAMPAIGN_STATUSES.includes(b.status)) throw badReq('Status must be planned, active, paused or ended');
    if (!blank(b.monthly_budget) && !isNonNeg(b.monthly_budget)) throw badReq('Monthly budget must be a number ≥ 0');
    if (!blank(b.start_date) && !isDate(b.start_date)) throw badReq('Start date must be a date (YYYY-MM-DD)');
    return {
      name: b.name.trim(),
      status: b.status,
      goal: b.goal?.trim(),
      landing_page: optionalLink(b.landing_page, 'Landing page'),
      monthly_budget: blank(b.monthly_budget) ? null : b.monthly_budget,
      start_date: blank(b.start_date) ? null : b.start_date,
      owner: b.owner?.trim(),
      notes: b.notes?.trim(),
      updated_by: c.get('user').id,
      updated_at: sqlNow(),
    };
  },
  // A campaign's results are its history. Ending it keeps them; deleting it
  // would not.
  async inUse(id) {
    const n = (await get('SELECT COUNT(*) AS c FROM ad_results WHERE campaign_id = ?', id)).c;
    return n ? `Cannot delete: this campaign has ${n} month(s) of results — set it to Ended instead, so its history stays` : null;
  },
});

// ---- a campaign's month ----------------------------------------------------
export const adResults = crudRouter({
  table: 'ad_results',
  listSql: `SELECT r.*, c.name AS campaign_name, c.monthly_budget, u.full_name AS updated_by_name
              FROM ad_results r
              JOIN ad_campaigns c ON c.id = r.campaign_id
              LEFT JOIN users u ON u.id = r.updated_by
             ORDER BY r.month DESC, c.name COLLATE NOCASE`,
  conflict: 'That campaign already has results for that month — edit them instead',
  writeRole: 'staff',
  deleteRole: 'manager',
  after: (row, c) => ads.budgetCheck([row.month], c.get('user').full_name),
  async parse(b, c) {
    if (!isId(b.campaign_id) || !(await get('SELECT id FROM ad_campaigns WHERE id = ?', b.campaign_id))) {
      throw badReq('Choose the campaign');
    }
    if (!isMonth(b.month)) throw badReq('Month is required (YYYY-MM)');
    if (!isCount(b.impressions)) throw badReq('Impressions must be a whole number ≥ 0');
    if (!isCount(b.clicks)) throw badReq('Clicks must be a whole number ≥ 0');
    // The two sit side by side in the Google Ads report; this is the swap that
    // copying them by hand makes easy.
    if (b.clicks > b.impressions) throw badReq('Clicks can’t be more than impressions — check the two weren’t swapped');
    if (!isNonNeg(b.cost)) throw badReq('Cost must be a number ≥ 0');
    if (!isNonNeg(b.conversions)) throw badReq('Conversions must be a number ≥ 0');
    // A month the sync filled in stays the sync's when only its notes change
    // (WP-9): typing figures in is what makes a month "typed in by hand",
    // which the sync then leaves alone until it has every day of the month.
    let updatedBy = c.get('user').id;
    const id = Number(c.req.param('id'));
    if (id) {
      const had = await get('SELECT campaign_id, month, impressions, clicks, cost, conversions, updated_by FROM ad_results WHERE id = ?', id);
      const same = had && had.updated_by == null && had.campaign_id === b.campaign_id && had.month === b.month
        && had.impressions === b.impressions && had.clicks === b.clicks
        && Math.abs(had.cost - b.cost) < 0.005 && Math.abs(had.conversions - b.conversions) < 1e-9;
      if (same) updatedBy = null;
    }
    return {
      campaign_id: b.campaign_id,
      month: b.month,
      impressions: b.impressions,
      clicks: b.clicks,
      cost: b.cost,
      conversions: b.conversions,
      notes: b.notes?.trim(),
      updated_by: updatedBy,
      updated_at: sqlNow(),
    };
  },
});

// ---- what Expenses has approved for Google Ads -------------------------------
// Google charges the card by itself, which is exactly how ad spend could slip
// past the approval policy. So the Ads page sets each month's spend against
// the Marketing expenses approved (and still pending) with Google as the
// vendor, dated in that month.
export const approvedAdSpend = new Hono();
approvedAdSpend.get('/', async (c) => c.json(await all(
  `SELECT substr(date, 1, 7) AS month,
          SUM(CASE WHEN status = 'approved' THEN amount ELSE 0 END) AS approved,
          SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END) AS pending
     FROM expenses
    WHERE category = 'Marketing' AND status IN ('approved', 'pending') AND lower(vendor) LIKE '%google%'
    GROUP BY month
    ORDER BY month DESC`
)));

// ---- what marketing brought in (review item 5, 30 Sep 2026) ----------------
// The business a month produced, before its traffic: website enquiries,
// sample requests, quotes sent and quotes won, with the month before for the
// comparison. A month is California's, from midnight there to midnight (UTC
// bounds from startOfBusinessDay, so the indexes serve). The month running
// now is set against the same days of the month before ("September 1–30 so
// far" against "August 1–30"), not the whole of it. One query.
const WINDOW_SQL = (w, suffix) => `
  (SELECT COUNT(*) FROM customer_activities WHERE kind = 'form' AND happened_at >= ?${w} AND happened_at < ?${w + 1}) AS enquiries${suffix},
  (SELECT COUNT(*) FROM samples WHERE created_at >= ?${w + 2} AND created_at < ?${w + 3}) AS samples${suffix},
  (SELECT COUNT(*) FROM documents WHERE doc_type = 'quote' AND status != 'void' AND issued_at >= ?${w + 2} AND issued_at < ?${w + 3}) AS quotes${suffix},
  (SELECT IFNULL(SUM(amount), 0) FROM documents WHERE doc_type = 'quote' AND status != 'void' AND issued_at >= ?${w + 2} AND issued_at < ?${w + 3}) AS quoted${suffix},
  (SELECT COUNT(*) FROM quote_outcomes qo JOIN documents d ON d.id = qo.document_id
    WHERE qo.outcome = 'accepted' AND d.status != 'void' AND qo.created_at >= ?${w + 2} AND qo.created_at < ?${w + 3}) AS wins${suffix},
  (SELECT IFNULL(SUM(d.amount), 0) FROM quote_outcomes qo JOIN documents d ON d.id = qo.document_id
    WHERE qo.outcome = 'accepted' AND d.status != 'void' AND qo.created_at >= ?${w + 2} AND qo.created_at < ?${w + 3}) AS won${suffix}`;
const RESULTS_SQL = `SELECT ${WINDOW_SQL(1, '')}, ${WINDOW_SQL(5, '_before')}`;
const stampOf = (ymd) => new Date(startOfBusinessDay(ymd)).toISOString().slice(0, 19).replace('T', ' ');
const nextMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
const prevMonthOf = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

export const results = new Hono();
results.get('/', async (c) => {
  const now = today();
  const month = isMonth(c.req.query('month')) ? c.req.query('month') : now.slice(0, 7);
  const before = prevMonthOf(month);
  const from = `${month}-01`;
  const to = `${nextMonth(month)}-01`;
  const beforeFrom = `${before}-01`;
  // This month so far: the month before up to the same day (or its last day).
  const through = month === now.slice(0, 7) ? Number(now.slice(8, 10)) : null;
  const beforeTo = through ? [addDays(beforeFrom, through), from].sort()[0] : from;
  const row = await get(RESULTS_SQL, from, to, stampOf(from), stampOf(to), beforeFrom, beforeTo, stampOf(beforeFrom), stampOf(beforeTo));
  return c.json({ month, before, through, before_through: through ? Number(addDays(beforeTo, -1).slice(8, 10)) : null, ...row });
});

// ---- Google Analytics, pulled (ga4.js) ------------------------------------
export const ga = new Hono();
ga.get('/status', async (c) => c.json(await ga4.status()));
ga.put('/settings', requireRole('manager'), async (c) => {
  const id = String((await readBody(c)).property_id ?? '').trim();
  if (id && !/^\d{5,15}$/.test(id)) throw badReq('A GA4 property id is a number — Admin → Property details in Google Analytics');
  await ga4.setPropertyId(id, c.get('user').id);
  return c.json(await ga4.status());
});
// The key file, uploaded from the page (keys.js). Checked before it is kept.
ga.put('/key', requireRole('manager'), async (c) => {
  const raw = String((await readBody(c)).key_json ?? '').trim();
  if (!raw || raw.length > 20000) throw badReq('Upload the JSON key file Google downloaded for the service account');
  const account = ga4.parseAccount(raw);
  if (!account) throw badReq('That is not a Google service-account key file — it should have "client_email" and "private_key" in it');
  if (!(await ga4.canSign(account))) throw badReq('That key file is damaged — download a new key from Google Cloud and upload that');
  await keys.setKey('ga_service_account', raw, c.get('user').id);
  return c.json(await ga4.status());
});
ga.delete('/key', requireRole('manager'), async (c) => {
  await keys.clearKey('ga_service_account');
  return c.json(await ga4.status());
});
// The Google script's key, for a manager setting it up (routes/ga4.js takes the calls).
ga.get('/setup', requireRole('manager'), async (c) => c.json({ key: await ga4.scriptKey(true), path: '/api/ga4/push' }));
ga.post('/setup/rotate', requireRole('manager'), async (c) => c.json({ key: await ga4.rotateScriptKey(c.get('user').id), path: '/api/ga4/push' }));
// Stop using the script: its key stops working, and the page no longer counts it as connected.
ga.delete('/setup', requireRole('manager'), async (c) => {
  await ga4.disconnectScript();
  return c.json(await ga4.status());
});
ga.post('/sync', requireRole('manager'), async (c) => {
  const result = await ga4.sync();
  return c.json({ ...result, status: await ga4.status() }, result.ok ? 200 : 502);
});
ga.get('/daily', async (c) => c.json(await all(`SELECT * FROM web_daily WHERE date >= date('now', '-90 days') ORDER BY date`)));
ga.get('/pages', async (c) => {
  const q = c.req.query('month');
  const month = isMonth(q) ? q : (await get(`SELECT MAX(month) AS m FROM web_pages`))?.m;
  return c.json(month ? await all(`SELECT * FROM web_pages WHERE month = ? ORDER BY views DESC`, month) : []);
});
