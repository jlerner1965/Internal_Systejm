// Marketing: the website's monthly figures from Google Analytics, and Google
// Ads campaigns with their monthly results — typed in each month (the schema
// says why not the APIs). Marketing keeps these records, so staff may add and
// edit them; deleting one is a manager's call, as it is everywhere else.
// Mirrored for the Worker in worker/src/routes/marketing.js.
const express = require('express');
const { get, all } = require('../db');
const { crudRouter } = require('./masters');
const { requireRole } = require('../auth');
const notify = require('../notify');
const ga4 = require('../ga4');
const keys = require('../keys');
const { bad, isStr, isNum, isNonNeg, isDate, isMonth, isId, sqlNow, parseLink } = require('../validate');

const blank = (v) => v === undefined || v === null || v === '';
const isCount = (v) => Number.isInteger(v) && v >= 0;

// An optional web address: returns [href] when present and valid, [null] when
// blank, or sends the 400 and returns null.
function optionalLink(res, value, label) {
  if (blank(value)) return [null];
  const url = parseLink(value);
  if (!url) return bad(res, `${label} must be a web address, starting https://`);
  if (url.username || url.password) return bad(res, `Take the login out of the ${label.toLowerCase()} — never store a password`);
  return [url.href];
}

// ---- website reports (Google Analytics) ------------------------------------
const WEB_COUNTS = [['users', 'Users'], ['sessions', 'Sessions'], ['views', 'Views'], ['key_events', 'Key events']];

const webReports = crudRouter({
  table: 'web_reports',
  listSql: `SELECT w.*, u.full_name AS updated_by_name, d.title AS document_title, d.file_format AS document_format
              FROM web_reports w
              LEFT JOIN users u ON u.id = w.updated_by
              LEFT JOIN documents d ON d.id = w.document_id
             ORDER BY w.month DESC`,
  conflict: 'That month already has a report — edit it instead',
  writeRole: 'staff',
  deleteRole: 'manager',
  parse(b, res, req) {
    if (!isMonth(b.month)) return bad(res, 'Month is required (YYYY-MM)');
    for (const [key, label] of WEB_COUNTS) {
      if (!blank(b[key]) && !isCount(b[key])) return bad(res, `${label} must be a whole number ≥ 0`);
    }
    if (!blank(b.engagement_rate) && !(isNum(b.engagement_rate) && b.engagement_rate >= 0 && b.engagement_rate <= 100)) {
      return bad(res, 'Engagement rate is a percentage between 0 and 100');
    }
    const link = optionalLink(res, b.report_url, 'Report link');
    if (!link) return null;
    if (!blank(b.document_id) && !(isId(b.document_id) && get('SELECT id FROM documents WHERE id = ?', b.document_id))) {
      return bad(res, 'That report file is not in Documents');
    }
    const row = {
      month: b.month,
      engagement_rate: blank(b.engagement_rate) ? null : b.engagement_rate,
      top_sources: b.top_sources?.trim(),
      notes: b.notes?.trim(),
      report_url: link[0],
      document_id: blank(b.document_id) ? null : b.document_id,
      updated_by: req.user.id,
      updated_at: sqlNow(),
    };
    for (const [key] of WEB_COUNTS) row[key] = blank(b[key]) ? null : b[key];
    return row;
  },
});

// ---- Google Ads campaigns --------------------------------------------------
const CAMPAIGN_STATUSES = ['planned', 'active', 'paused', 'ended'];

const campaigns = crudRouter({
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
  parse(b, res, req) {
    if (!isStr(b.name)) return bad(res, 'Campaign name is required');
    if (!CAMPAIGN_STATUSES.includes(b.status)) return bad(res, 'Status must be planned, active, paused or ended');
    if (!blank(b.monthly_budget) && !isNonNeg(b.monthly_budget)) return bad(res, 'Monthly budget must be a number ≥ 0');
    if (!blank(b.start_date) && !isDate(b.start_date)) return bad(res, 'Start date must be a date (YYYY-MM-DD)');
    const link = optionalLink(res, b.landing_page, 'Landing page');
    if (!link) return null;
    return {
      name: b.name.trim(),
      status: b.status,
      goal: b.goal?.trim(),
      landing_page: link[0],
      monthly_budget: blank(b.monthly_budget) ? null : b.monthly_budget,
      start_date: blank(b.start_date) ? null : b.start_date,
      owner: b.owner?.trim(),
      notes: b.notes?.trim(),
      updated_by: req.user.id,
      updated_at: sqlNow(),
    };
  },
  // A campaign's results are its history. Ending it keeps them; deleting it
  // would not.
  inUse(id) {
    const n = get('SELECT COUNT(*) AS c FROM ad_results WHERE campaign_id = ?', id).c;
    return n ? `Cannot delete: this campaign has ${n} month(s) of results — set it to Ended instead, so its history stays` : null;
  },
});

// ---- a campaign's month ----------------------------------------------------
const adResults = crudRouter({
  table: 'ad_results',
  listSql: `SELECT r.*, c.name AS campaign_name, c.monthly_budget, u.full_name AS updated_by_name
              FROM ad_results r
              JOIN ad_campaigns c ON c.id = r.campaign_id
              LEFT JOIN users u ON u.id = r.updated_by
             ORDER BY r.month DESC, c.name COLLATE NOCASE`,
  conflict: 'That campaign already has results for that month — edit them instead',
  writeRole: 'staff',
  deleteRole: 'manager',
  after: (row, req) => adSpendChecked(row.month, req.user),
  parse(b, res, req) {
    if (!isId(b.campaign_id) || !get('SELECT id FROM ad_campaigns WHERE id = ?', b.campaign_id)) {
      return bad(res, 'Choose the campaign');
    }
    if (!isMonth(b.month)) return bad(res, 'Month is required (YYYY-MM)');
    if (!isCount(b.impressions)) return bad(res, 'Impressions must be a whole number ≥ 0');
    if (!isCount(b.clicks)) return bad(res, 'Clicks must be a whole number ≥ 0');
    // The two sit side by side in the Google Ads report; this is the swap that
    // copying them by hand makes easy.
    if (b.clicks > b.impressions) return bad(res, 'Clicks can’t be more than impressions — check the two weren’t swapped');
    if (!isNonNeg(b.cost)) return bad(res, 'Cost must be a number ≥ 0');
    if (!isNonNeg(b.conversions)) return bad(res, 'Conversions must be a number ≥ 0');
    return {
      campaign_id: b.campaign_id,
      month: b.month,
      impressions: b.impressions,
      clicks: b.clicks,
      cost: b.cost,
      conversions: b.conversions,
      notes: b.notes?.trim(),
      updated_by: req.user.id,
      updated_at: sqlNow(),
    };
  },
});

// Once a month's results are in, the month's spend against the budgets of the
// campaigns that ran — raised once per month, as a heads-up.
function adSpendChecked(month, user) {
  const totals = get(
    `SELECT IFNULL(SUM(r.cost), 0) AS cost, IFNULL(SUM(c.monthly_budget), 0) AS budget,
            SUM(CASE WHEN c.monthly_budget IS NULL THEN 1 ELSE 0 END) AS unbudgeted
       FROM ad_results r JOIN ad_campaigns c ON c.id = r.campaign_id
      WHERE r.month = ?`,
    month
  );
  if (!totals || totals.unbudgeted > 0 || !(totals.cost > totals.budget + 0.005)) return;
  notify.raise('ads.over_budget', {
    once: true, ref: { type: 'ad_month', id: Number(month.replace('-', '')) },
    subject: `Google Ads spent $${totals.cost.toFixed(2)} in ${month}, over the $${totals.budget.toFixed(2)} budgeted`,
    body: `The results ${user.full_name} entered put ${month}'s Google Ads spend at $${totals.cost.toFixed(2)}, against $${totals.budget.toFixed(2)} budgeted across the campaigns that ran.\n\nOpen it: ${notify.link('/marketing/ads')}`,
  });
}

// ---- what Expenses has approved for Google Ads -------------------------------
// Google charges the card by itself, which is exactly how ad spend could slip
// past the approval policy. So the Ads page sets each month's spend against
// the Marketing expenses approved (and still pending) with Google as the
// vendor, dated in that month.
const approvedAdSpend = express.Router();
approvedAdSpend.get('/', (req, res) => {
  res.json(all(
    `SELECT substr(date, 1, 7) AS month,
            SUM(CASE WHEN status = 'approved' THEN amount ELSE 0 END) AS approved,
            SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END) AS pending
       FROM expenses
      WHERE category = 'Marketing' AND status IN ('approved', 'pending') AND lower(vendor) LIKE '%google%'
      GROUP BY month
      ORDER BY month DESC`
  ));
});

// ---- Google Analytics, pulled (ga4.js) ------------------------------------
// Status for the page, the property id (a setting, not a secret), the daily
// trend and top pages the sync stored, and a manager's "Sync now" — or,
// with no key file, the Google script's key.
const ga = express.Router();
ga.get('/status', (req, res) => res.json(ga4.status()));
ga.put('/settings', requireRole('manager'), (req, res) => {
  const id = String((req.body || {}).property_id ?? '').trim();
  if (id && !/^\d{5,15}$/.test(id)) return bad(res, 'A GA4 property id is a number — Admin → Property details in Google Analytics');
  ga4.setPropertyId(id, req.user.id);
  res.json(ga4.status());
});
// The key file, uploaded from the page (keys.js). Checked before it is kept:
// it has to be a Google service-account key whose private half can sign.
ga.put('/key', requireRole('manager'), async (req, res) => {
  const raw = String((req.body || {}).key_json ?? '').trim();
  if (!raw || raw.length > 20000) return bad(res, 'Upload the JSON key file Google downloaded for the service account');
  const account = ga4.parseAccount(raw);
  if (!account) return bad(res, 'That is not a Google service-account key file — it should have "client_email" and "private_key" in it');
  if (!(await ga4.canSign(account))) return bad(res, 'That key file is damaged — download a new key from Google Cloud and upload that');
  keys.setKey('ga_service_account', raw, req.user.id);
  res.json(ga4.status());
});
ga.delete('/key', requireRole('manager'), (req, res) => {
  keys.clearKey('ga_service_account');
  res.json(ga4.status());
});
// The Google script's key, for a manager setting it up (routes/ga4.js takes the calls).
ga.get('/setup', requireRole('manager'), (req, res) => res.json({ key: ga4.scriptKey(true), path: '/api/ga4/push' }));
ga.post('/setup/rotate', requireRole('manager'), (req, res) => res.json({ key: ga4.rotateScriptKey(req.user.id), path: '/api/ga4/push' }));
// Stop using the script: its key stops working, and the page no longer counts it as connected.
ga.delete('/setup', requireRole('manager'), (req, res) => {
  ga4.disconnectScript();
  res.json(ga4.status());
});
ga.post('/sync', requireRole('manager'), async (req, res) => {
  const result = await ga4.sync();
  res.status(result.ok ? 200 : 502).json({ ...result, status: ga4.status() });
});
ga.get('/daily', (req, res) => res.json(all(`SELECT * FROM web_daily WHERE date >= date('now', '-90 days') ORDER BY date`)));
ga.get('/pages', (req, res) => {
  const month = isMonth(req.query.month) ? req.query.month : get(`SELECT MAX(month) AS m FROM web_pages`)?.m;
  res.json(month ? all(`SELECT * FROM web_pages WHERE month = ? ORDER BY views DESC`, month) : []);
});

module.exports = { webReports, campaigns, adResults, approvedAdSpend, ga };
