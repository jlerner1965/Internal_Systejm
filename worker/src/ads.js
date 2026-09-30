// Google Ads, connected — the Worker port of server/src/ads.js. Same
// milestones, same SQL; D1 calls are async, and what the script sends is
// written in one batch, so a sync lands whole or not at all.
import { get, all, run, batch } from './db.js';
import * as keys from './keys.js';
import { setting, setSetting, raise, link } from './notify.js';
import { round2 } from './money.js';

export const MILESTONES = [
  { key: 'qualified', label: 'Qualified lead', hint: 'A sample requested for them, or marked qualified by hand', default: 'AragoCor - Qualified lead', category: 'QUALIFIED_LEAD', valued: false },
  { key: 'sample_shipped', label: 'Sample shipped', hint: 'A sample went out to them', default: 'AragoCor - Sample shipped', category: 'QUALIFIED_LEAD', valued: false },
  { key: 'quote_accepted', label: 'Quote accepted', hint: 'They said yes to a quote — its amount is the value', default: 'AragoCor - Quote accepted', category: 'CONVERTED_LEAD', valued: true },
  { key: 'customer_paid', label: 'Customer paid', hint: 'Their first invoice paid in full — its total is the value', default: 'AragoCor - Customer paid', category: 'CONVERTED_LEAD', valued: true },
];
export const MILESTONE_KEYS = MILESTONES.map((m) => m.key);
// Google accepts a conversion up to 90 days after the click.
export const WINDOW_DAYS = 90;

/** The conversion-action name for each milestone, as set on the page. */
export async function conversionNames() {
  let saved = {};
  try { saved = JSON.parse((await setting('ads_conversion_names')) || '{}') || {}; } catch { saved = {}; }
  return Object.fromEntries(MILESTONES.map((m) => [m.key, typeof saved[m.key] === 'string' && saved[m.key].trim() ? saved[m.key].trim() : m.default]));
}

const newKey = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** The script's key: made the first time a manager opens the page. */
export async function scriptKey(create = true) {
  let k = await keys.stored('ads_script_key');
  if (!k && create) {
    k = newKey();
    await keys.setKey('ads_script_key', k, null);
  }
  return k;
}
export async function rotateScriptKey(userId) {
  const k = newKey();
  await keys.setKey('ads_script_key', k, userId);
  return k;
}

const sqlNowUtc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/**
 * Record that a company reached a milestone. Only a company that came from a
 * Google Ads click counts; a click too old for Google, or an iOS click the
 * script cannot upload, is kept as skipped with the reason. Once per
 * company and milestone. Never throws — it runs inside other work.
 */
export async function milestone(customerId, kind, { value = null } = {}) {
  try {
    if (!MILESTONE_KEYS.includes(kind) || !customerId) return null;
    const a = await get('SELECT gclid, gbraid, wbraid, click_at FROM lead_attribution WHERE customer_id = ?', customerId);
    if (!a || !(a.gclid || a.gbraid || a.wbraid)) return null;
    const clickMs = Date.parse(`${String(a.click_at || '').replace(' ', 'T')}Z`);
    const tooOld = Number.isFinite(clickMs) && Date.now() - clickMs > WINDOW_DAYS * 864e5;
    const note = tooOld ? `The ad click is more than ${WINDOW_DAYS} days old — Google no longer takes it`
      : !a.gclid ? 'An iOS click (gbraid / wbraid): the script uploads clicks by gclid only' : null;
    await run(
      `INSERT INTO ads_conversions (customer_id, milestone, gclid, gbraid, wbraid, click_at, converted_at, value, status, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (customer_id, milestone) DO NOTHING`,
      customerId, kind, a.gclid, a.gbraid, a.wbraid, a.click_at, sqlNowUtc(), value == null ? null : Math.round(Number(value) * 100) / 100,
      note ? 'skipped' : 'pending', note
    );
    return await get('SELECT * FROM ads_conversions WHERE customer_id = ? AND milestone = ?', customerId, kind);
  } catch (err) {
    console.error('ads milestone failed:', err);
    return null;
  }
}

/* ------------------------------------------------------ what the script does */

/**
 * GET /api/ads/sync — the conversions to upload, and the clicks to look up.
 * Google may not record a conversion within a day of its click, so one that
 * came that quickly waits for the next day's run. Each carries an order id,
 * so Google counts a conversion sent twice only once.
 */
export async function pending() {
  const names = await conversionNames();
  const conversions = (await all(
    `SELECT id, gclid, milestone, converted_at, value, currency FROM ads_conversions
      WHERE status = 'pending' AND gclid IS NOT NULL AND (click_at IS NULL OR click_at <= datetime('now', '-1 day'))
      ORDER BY id LIMIT 500`
  )).map((c) => ({
    id: c.id, order_id: `aragocor-${c.id}`, gclid: c.gclid, conversion_name: names[c.milestone],
    // Google's format, in UTC: 2026-09-28 14:05:00+0000.
    // No value (a lead, a sample) leaves the conversion action's own value to count.
    conversion_time: `${c.converted_at}+0000`, value: c.value, currency: c.currency,
  }));
  const clicks = await all(
    `SELECT la.gclid, la.click_at FROM lead_attribution la
      WHERE la.gclid IS NOT NULL AND la.click_at >= datetime('now', '-${WINDOW_DAYS} days')
        AND NOT EXISTS (SELECT 1 FROM ads_clicks ac WHERE ac.gclid = la.gclid)
      ORDER BY la.click_at DESC LIMIT 200`
  );
  // The script looks each click up on its day in the account's time zone.
  // It makes any of these conversion actions the account does not have yet.
  const actions = MILESTONES.map((m) => ({ name: names[m.key], category: m.category, valued: m.valued }));
  // No day synced by a script that says what it asked for (WP-9): its first
  // run fetches 90 days, not 30, so the Ads page starts with three months. A
  // first run whose report failed sends no span, so the next run tries the
  // 90 days again; a script pasted over one from before WP-9 starts with 90.
  const firstSync = !(await setting('ads_coverage'));
  return { conversions, clicks, actions, first_sync: firstSync };
}

const text = (v, n) => (v == null ? null : String(v).slice(0, n));
const number = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// Days as whole numbers, for the sync's coverage.
const dayNumber = (d) => Date.parse(`${d}T00:00:00Z`) / 864e5;
const dayOf = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const nextMonth = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const realDay = (d) => ISO_DAY.test(String(d)) && Number.isFinite(dayNumber(d)) && dayOf(dayNumber(d)) === d;

/**
 * The days the syncs have reported without a gap (WP-9), grown by one more
 * push's span: a span that overlaps or touches it extends it; one after a gap
 * starts it again. Every day in it was asked of Google, so a day with no rows
 * is a day nothing ran, not a day missing.
 */
export function grownCoverage(had, span) {
  if (!span) return had;
  if (had && dayNumber(span.from) <= dayNumber(had.to) + 1 && dayNumber(span.to) >= dayNumber(had.from) - 1) {
    return { from: span.from < had.from ? span.from : had.from, to: span.to > had.to ? span.to : had.to };
  }
  return !had || span.to > had.to ? { from: span.from, to: span.to } : had;
}

/** Of these months, the ones the coverage holds from the first to the last day. */
export function wholeMonths(coverage, months) {
  if (!coverage) return [];
  return months.filter((m) => coverage.from <= `${m}-01` && coverage.to >= dayOf(dayNumber(`${nextMonth(m)}-01`) - 1));
}

const CAMPAIGNS_SQL = `
  INSERT INTO ad_campaigns (name, status, notes)
  SELECT DISTINCT json_extract(value, '$.campaign_name'), 'active', 'Added by the Google Ads sync'
    FROM json_each(?) WHERE true
  ON CONFLICT (name) DO NOTHING`;
const DAILY_SQL = `
  INSERT INTO ads_daily (date, campaign_id, campaign_name, impressions, clicks, cost, conversions, conversion_value, synced_at)
  SELECT json_extract(value, '$.date'), json_extract(value, '$.campaign_id'), json_extract(value, '$.campaign_name'),
         json_extract(value, '$.impressions'), json_extract(value, '$.clicks'), json_extract(value, '$.cost'),
         json_extract(value, '$.conversions'), json_extract(value, '$.conversion_value'), datetime('now')
    FROM json_each(?) WHERE true
  ON CONFLICT (date, campaign_id) DO UPDATE SET campaign_name = excluded.campaign_name, impressions = excluded.impressions,
    clicks = excluded.clicks, cost = excluded.cost, conversions = excluded.conversions,
    conversion_value = excluded.conversion_value, synced_at = excluded.synced_at`;
const ROLLUP_SQL = `
  INSERT INTO ad_results (campaign_id, month, impressions, clicks, cost, conversions, updated_at)
  SELECT c.id, substr(d.date, 1, 7), SUM(d.impressions), SUM(d.clicks), ROUND(SUM(d.cost), 2), SUM(d.conversions), datetime('now')
    FROM ads_daily d JOIN ad_campaigns c ON c.name = d.campaign_name
   WHERE substr(d.date, 1, 7) IN (SELECT value FROM json_each(?))
   GROUP BY c.id, substr(d.date, 1, 7)
  ON CONFLICT (campaign_id, month) DO UPDATE SET impressions = excluded.impressions, clicks = excluded.clicks,
    cost = excluded.cost, conversions = excluded.conversions, updated_by = NULL, updated_at = excluded.updated_at
  WHERE ad_results.updated_by IS NULL OR excluded.month IN (SELECT value FROM json_each(?))`;
const TERMS_DELETE_SQL = 'DELETE FROM ads_search_terms';
const TERMS_SQL = `
  INSERT INTO ads_search_terms (term, campaign_name, impressions, clicks, cost, conversions)
  SELECT json_extract(value, '$.term'), json_extract(value, '$.campaign_name'), json_extract(value, '$.impressions'),
         json_extract(value, '$.clicks'), json_extract(value, '$.cost'), json_extract(value, '$.conversions')
    FROM json_each(?) WHERE true
  ON CONFLICT (term, campaign_name) DO UPDATE SET impressions = excluded.impressions, clicks = excluded.clicks,
    cost = excluded.cost, conversions = excluded.conversions`;
const CLICKS_SQL = `
  INSERT INTO ads_clicks (gclid, click_date, campaign_id, campaign_name, ad_group, keyword, match_type)
  SELECT json_extract(value, '$.gclid'), json_extract(value, '$.date'), json_extract(value, '$.campaign_id'),
         json_extract(value, '$.campaign_name'), json_extract(value, '$.ad_group'), json_extract(value, '$.keyword'),
         json_extract(value, '$.match_type')
    FROM json_each(?) WHERE true
  ON CONFLICT (gclid) DO NOTHING`;
const SENT_SQL = `UPDATE ads_conversions SET status = 'sent', sent_at = datetime('now') WHERE status = 'pending' AND id IN (SELECT value FROM json_each(?))`;
const SETTING_SQL = `
  INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, NULL, datetime('now'))
  ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`;

// Rows for the same key are added together: Google reports a search term once
// per ad group, and the table keeps one row per term and campaign.
function merge(rows, keyOf, sums) {
  const out = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    const had = out.get(k);
    if (!had) out.set(k, r);
    else for (const f of sums) had[f] += r[f];
  }
  return [...out.values()].map((r) => ({ ...r, cost: Math.round(r.cost * 100) / 100 }));
}

/**
 * Clean what the script sent: known shapes only, numbers as numbers, and
 * bounded — each list is one bound value in one statement, and D1 takes a
 * value of up to 2 MB.
 */
export function cleanPush(body) {
  const b = body && typeof body === 'object' ? body : {};
  const days = merge((Array.isArray(b.days) ? b.days : []).slice(0, 5000)
    .filter((d) => d && realDay(d.date) && d.campaign_id != null && d.campaign_name)
    .map((d) => ({
      date: d.date, campaign_id: text(d.campaign_id, 40), campaign_name: text(d.campaign_name, 200),
      impressions: Math.round(number(d.impressions)), clicks: Math.round(number(d.clicks)),
      cost: number(d.cost), conversions: number(d.conversions), conversion_value: number(d.conversion_value),
    })), (d) => `${d.date}|${d.campaign_id}`, ['impressions', 'clicks', 'cost', 'conversions', 'conversion_value']);
  const terms = merge((Array.isArray(b.search_terms) ? b.search_terms : []).slice(0, 2000)
    .filter((t) => t && t.term && t.campaign_name)
    .map((t) => ({
      term: text(t.term, 200), campaign_name: text(t.campaign_name, 200), impressions: Math.round(number(t.impressions)),
      clicks: Math.round(number(t.clicks)), cost: number(t.cost), conversions: number(t.conversions),
    })), (t) => `${t.term.toLowerCase()}|${t.campaign_name}`, ['impressions', 'clicks', 'cost', 'conversions']).slice(0, 1000);
  const clicks = (Array.isArray(b.clicks) ? b.clicks : []).slice(0, 2000)
    .filter((c) => c && /^[A-Za-z0-9_-]{10,256}$/.test(String(c.gclid || '')))
    .map((c) => ({
      gclid: String(c.gclid), date: ISO_DAY.test(c.date) ? c.date : null, campaign_id: text(c.campaign_id, 40),
      campaign_name: text(c.campaign_name, 200), ad_group: text(c.ad_group, 200), keyword: text(c.keyword, 200), match_type: text(c.match_type, 40),
    }));
  const sent = (Array.isArray(b.sent) ? b.sent : []).map(Number).filter(Number.isInteger).slice(0, 1000);
  const a = b.account && typeof b.account === 'object' ? b.account : null;
  const account = a ? {
    id: text(a.id, 40), name: text(a.name, 200), currency: text(a.currency, 8),
    // What the script checks in the account for Setup: auto-tagging, and the conversion actions.
    auto_tagging: typeof a.auto_tagging === 'boolean' ? a.auto_tagging : null,
    conversion_actions: Array.isArray(a.conversion_actions)
      ? a.conversion_actions.slice(0, 200).filter((c) => c && c.name)
        .map((c) => ({ name: text(c.name, 200), type: text(c.type, 40), status: text(c.status, 20) }))
      : null,
  } : null;
  // The days the script asked Google for (WP-9): the last 30, or 90 on the
  // first run. A script from before WP-9 sends none. It counts only if every
  // one of those days arrived: not beside a failed campaign-days report, not
  // when there were more rows than are kept, and never a day still to come.
  const w = b.window && typeof b.window === 'object' ? b.window : null;
  const reportFailed = (Array.isArray(b.errors) ? b.errors : []).some((e) => String(e).startsWith('Campaign days:'));
  const cut = Array.isArray(b.days) && b.days.length > 5000;
  const tomorrow = Math.floor(Date.now() / 864e5) + 1;
  const span = !reportFailed && !cut && w && realDay(w.from) && realDay(w.to) && w.from <= w.to
    && dayNumber(w.to) - dayNumber(w.from) <= 400 && dayNumber(w.to) <= tomorrow
    ? { from: w.from, to: w.to } : null;
  // What the script set up in the account on this run (conversion actions made, auto-tagging turned on).
  const changes = (Array.isArray(b.changes) ? b.changes : []).filter((c) => typeof c === 'string' && c.trim()).slice(0, 10).map((c) => text(c.trim(), 200));
  return { days, terms, clicks, sent, account, span, changes, errors: Array.isArray(b.errors) ? b.errors.slice(0, 20).map((e) => text(e, 300)) : [] };
}

/**
 * POST /api/ads/sync — store what the script found. A month typed in by hand
 * (ad_results.updated_by set) is replaced only once the syncs have covered
 * every day of it (WP-9): a first sync of the last 20 days of September leaves
 * the September someone typed in alone. Returns the months it touched.
 */
export async function store(body) {
  const p = cleanPush(body);
  const writes = [];
  const months = [...new Set(p.days.map((d) => d.date.slice(0, 7)))].sort();
  let coverage = null;
  if (p.span) {
    let had = null;
    try { had = JSON.parse((await setting('ads_coverage')) || 'null'); } catch { had = null; }
    coverage = grownCoverage(had && realDay(had.from) && realDay(had.to) ? had : null, p.span);
  }
  if (p.days.length) {
    writes.push({ sql: CAMPAIGNS_SQL, params: [JSON.stringify(p.days)] });
    writes.push({ sql: DAILY_SQL, params: [JSON.stringify(p.days)] });
    writes.push({ sql: ROLLUP_SQL, params: [JSON.stringify(months), JSON.stringify(wholeMonths(coverage, months))] });
  }
  if (coverage) writes.push({ sql: SETTING_SQL, params: ['ads_coverage', JSON.stringify(coverage)] });
  if (Array.isArray(body?.search_terms)) {
    writes.push({ sql: TERMS_DELETE_SQL });
    if (p.terms.length) writes.push({ sql: TERMS_SQL, params: [JSON.stringify(p.terms)] });
  }
  if (p.clicks.length) writes.push({ sql: CLICKS_SQL, params: [JSON.stringify(p.clicks)] });
  if (p.sent.length) writes.push({ sql: SENT_SQL, params: [JSON.stringify(p.sent)] });
  if (p.account) writes.push({ sql: SETTING_SQL, params: ['ads_account', JSON.stringify(p.account)] });
  const message = `${p.days.length} campaign-days, ${p.terms.length} search terms, ${p.clicks.length} clicks matched, ${p.sent.length} conversions uploaded`
    + (p.changes.length ? ` · set up in Google Ads: ${p.changes.join('; ')}` : '')
    + (p.errors.length ? ` · ${p.errors.length} problem${p.errors.length === 1 ? '' : 's'}: ${p.errors[0]}` : '');
  writes.push({ sql: `INSERT INTO sync_runs (source, ok, message) VALUES ('google_ads', ?, ?)`, params: [p.errors.length ? 0 : 1, message] });
  await batch(writes);
  return { ok: true, message, months };
}

/**
 * Months of Google Ads spend against the budgets, once their results change:
 * typed in (`by` names who) or synced (WP-9). The campaigns that have a
 * budget are set against their budgets, raised once a month. A campaign with
 * results and no budget raises its own "set a budget", once, instead of
 * silencing the check for everyone (a campaign the sync adds has none). What
 * was raised before is left out in the query, and at most MAX_ALERTS new ones
 * go per call (the rest come with the next), so a request stays small.
 */
export const MAX_ALERTS = 5;
const OVER_BUDGET_SQL = `
  SELECT r.month, ROUND(SUM(r.cost), 2) AS cost, ROUND(SUM(c.monthly_budget), 2) AS budget
    FROM ad_results r JOIN ad_campaigns c ON c.id = r.campaign_id
   WHERE r.month IN (SELECT value FROM json_each(?)) AND c.monthly_budget IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.event = 'ads.over_budget' AND n.ref_type = 'ad_month'
                      AND n.ref_id = CAST(replace(r.month, '-', '') AS INTEGER))
   GROUP BY r.month
  HAVING SUM(r.cost) > SUM(c.monthly_budget) + 0.005
   ORDER BY r.month`;
const NO_BUDGET_SQL = `
  SELECT c.id, c.name, r.month, IFNULL(r.cost, 0) AS cost
    FROM ad_results r JOIN ad_campaigns c ON c.id = r.campaign_id
   WHERE r.month IN (SELECT value FROM json_each(?)) AND c.monthly_budget IS NULL AND c.status != 'ended'
     AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.event = 'ads.over_budget' AND n.ref_type = 'ad_campaign' AND n.ref_id = c.id)
   ORDER BY c.id, r.month`;

export async function budgetCheck(months, by = null) {
  if (!months.length) return;
  const list = JSON.stringify(months);
  const [over, unbudgeted] = await Promise.all([all(OVER_BUDGET_SQL, list), all(NO_BUDGET_SQL, list)]);
  let raised = 0;
  for (const m of over) {
    if (raised >= MAX_ALERTS) return;
    if (await raise('ads.over_budget', {
      once: true, ref: { type: 'ad_month', id: Number(m.month.replace('-', '')) },
      subject: `Google Ads campaigns with a budget spent $${m.cost.toFixed(2)} in ${m.month}, over the $${m.budget.toFixed(2)} budgeted`,
      body: `As the figures stand after ${by ? `the results ${by} entered` : 'the Google Ads sync'}, the campaigns with a monthly budget spent $${m.cost.toFixed(2)} in ${m.month}, against $${m.budget.toFixed(2)} budgeted for them.\n\nOpen it: ${link('/marketing/ads')}`,
    })) raised += 1;
  }
  // The latest month each campaign with no budget has results in.
  const latest = new Map();
  for (const r of unbudgeted) latest.set(r.id, r);
  for (const r of latest.values()) {
    if (raised >= MAX_ALERTS) return;
    if (await raise('ads.over_budget', {
      once: true, ref: { type: 'ad_campaign', id: r.id },
      subject: `Set a monthly budget for the Google Ads campaign “${r.name}”`,
      body: `“${r.name}” spent $${round2(r.cost).toFixed(2)} in ${r.month} and has no monthly budget, so no over-budget warning can cover it. Set one on Marketing → Google Ads (Edit on the campaign).\n\nOpen it: ${link('/marketing/ads')}`,
    })) raised += 1;
  }
}

/* ------------------------------------------------------------ what it shows */

/**
 * What the script found in the Google Ads account — the conversion actions
 * and whether auto-tagging is on — set against what the system needs: each
 * milestone's action, by its exact name, importing clicks and enabled. Null
 * until a script that reports them has run.
 */
export function accountChecks(account, names) {
  if (!account || !Array.isArray(account.conversion_actions)) return null;
  const byName = new Map(account.conversion_actions.map((a) => [a.name, a]));
  // A near miss — other capitals, spaces or dashes — is named, so it can be put right.
  const loose = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const byLoose = new Map(account.conversion_actions.map((a) => [loose(a.name), a]));
  return {
    auto_tagging: typeof account.auto_tagging === 'boolean' ? account.auto_tagging : null,
    actions: MILESTONES.map((m) => {
      const found = byName.get(names[m.key]) || null;
      return {
        key: m.key, name: names[m.key], found: !!found, type: found?.type || null, status: found?.status || null,
        ok: !!found && found.type === 'UPLOAD_CLICKS' && found.status === 'ENABLED',
        near: found ? null : byLoose.get(loose(names[m.key]))?.name || null,
      };
    }),
  };
}

export async function status() {
  const last = await get(`SELECT * FROM sync_runs WHERE source = 'google_ads' ORDER BY id DESC LIMIT 1`);
  let account = null;
  try { account = JSON.parse((await setting('ads_account')) || 'null'); } catch { account = null; }
  const counts = await get(
    `SELECT SUM(status = 'pending') AS pending, SUM(status = 'sent') AS sent, SUM(status = 'skipped') AS skipped FROM ads_conversions`
  );
  const names = await conversionNames();
  return {
    connected: !!last, last_run: last || null, account,
    conversions: { pending: counts.pending || 0, sent: counts.sent || 0, skipped: counts.skipped || 0 },
    milestones: MILESTONES.map((m) => ({ ...m, name: names[m.key] })),
    checks: accountChecks(account, names),
  };
}

export async function setConversionNames(names, userId) {
  const clean = {};
  for (const m of MILESTONES) {
    const v = names && typeof names[m.key] === 'string' ? names[m.key].trim().slice(0, 100) : '';
    if (v) clean[m.key] = v;
  }
  await setSetting('ads_conversion_names', JSON.stringify(clean), userId);
}

/**
 * What the ads bring in, per campaign, over the last `days`: Google's cost,
 * clicks and conversions beside ours — leads, samples, quotes accepted,
 * customers and the money they paid — and the cost of each.
 */
export async function returns(days = 90) {
  const since = `-${Math.max(7, Math.min(400, Number(days) || 90))} days`;
  const spend = await all(
    `SELECT campaign_id, MAX(campaign_name) AS campaign_name, SUM(impressions) AS impressions, SUM(clicks) AS clicks,
            ROUND(SUM(cost), 2) AS cost, SUM(conversions) AS google_conversions
       FROM ads_daily WHERE date >= date('now', ?) GROUP BY campaign_id`,
    since
  );
  const leads = await all(
    `SELECT la.customer_id, la.utm_campaign, la.gclid, la.gbraid, la.wbraid, ac.campaign_id AS click_campaign_id, ac.campaign_name AS click_campaign,
            ac.keyword, c.name AS company, lc.closed_reason
       FROM lead_attribution la
       JOIN customers c ON c.id = la.customer_id
       LEFT JOIN lead_details lc ON lc.customer_id = la.customer_id
       LEFT JOIN ads_clicks ac ON ac.gclid = la.gclid
      WHERE la.first_seen_at >= datetime('now', ?)
        AND (la.gclid IS NOT NULL OR la.gbraid IS NOT NULL OR la.wbraid IS NOT NULL OR lower(la.utm_medium) IN ('cpc', 'ppc', 'paid'))`,
    since
  );
  const milestones = await all(
    `SELECT customer_id, milestone, value FROM ads_conversions
      WHERE customer_id IN (SELECT customer_id FROM lead_attribution WHERE first_seen_at >= datetime('now', ?))`,
    since
  );
  return summarise(spend, leads, milestones);
}

// Which campaign a lead belongs to: the one its click came from, else its
// campaign tag matched to a campaign's name or id.
export function summarise(spend, leads, milestones) {
  const rows = new Map(spend.map((s) => [s.campaign_id, { ...s, leads: 0, qualified: 0, samples: 0, quotes: 0, customers: 0, revenue: 0, companies: [] }]));
  const byName = new Map(spend.map((s) => [String(s.campaign_name).toLowerCase(), s.campaign_id]));
  const unknown = { campaign_id: null, campaign_name: 'Google Ads — campaign not known yet', impressions: 0, clicks: 0, cost: 0, google_conversions: 0, leads: 0, qualified: 0, samples: 0, quotes: 0, customers: 0, revenue: 0, companies: [] };
  const campaignOf = new Map();
  for (const l of leads) {
    const tag = String(l.utm_campaign || '').toLowerCase();
    const id = l.click_campaign_id || (l.utm_campaign && rows.has(l.utm_campaign) ? l.utm_campaign : byName.get(tag)) || null;
    let row = unknown;
    if (id) {
      // A campaign with leads but no spend in the window still gets its row.
      if (!rows.has(id)) {
        rows.set(id, { campaign_id: id, campaign_name: l.click_campaign || l.utm_campaign || id, impressions: 0, clicks: 0, cost: 0, google_conversions: 0, leads: 0, qualified: 0, samples: 0, quotes: 0, customers: 0, revenue: 0, companies: [] });
      }
      row = rows.get(id);
    }
    row.leads += 1;
    row.companies.push({ id: l.customer_id, name: l.company, keyword: l.keyword, not_a_fit: !!l.closed_reason });
    campaignOf.set(l.customer_id, row);
  }
  for (const m of milestones) {
    const row = campaignOf.get(m.customer_id);
    if (!row) continue;
    if (m.milestone === 'qualified') row.qualified += 1;
    if (m.milestone === 'sample_shipped') row.samples += 1;
    if (m.milestone === 'quote_accepted') row.quotes += 1;
    if (m.milestone === 'customer_paid') { row.customers += 1; row.revenue += Number(m.value) || 0; }
  }
  const list = [...rows.values()];
  if (unknown.leads) list.push(unknown);
  const per = (cost, n) => (n > 0 && cost > 0 ? Math.round((cost / n) * 100) / 100 : null);
  const out = list.map((r) => ({
    ...r, revenue: Math.round(r.revenue * 100) / 100,
    cost_per_lead: per(r.cost, r.leads), cost_per_sample: per(r.cost, r.samples), cost_per_customer: per(r.cost, r.customers),
    roas: r.cost > 0 && r.revenue > 0 ? Math.round((r.revenue / r.cost) * 100) / 100 : null,
  })).sort((a, b) => (b.cost - a.cost) || (b.leads - a.leads));
  const total = out.reduce((t, r) => ({
    cost: t.cost + r.cost, clicks: t.clicks + r.clicks, leads: t.leads + r.leads, samples: t.samples + r.samples,
    quotes: t.quotes + r.quotes, customers: t.customers + r.customers, revenue: t.revenue + r.revenue,
  }), { cost: 0, clicks: 0, leads: 0, samples: 0, quotes: 0, customers: 0, revenue: 0 });
  total.cost = Math.round(total.cost * 100) / 100;
  total.cost_per_lead = per(total.cost, total.leads);
  total.cost_per_customer = per(total.cost, total.customers);
  total.roas = total.cost > 0 && total.revenue > 0 ? Math.round((total.revenue / total.cost) * 100) / 100 : null;
  return { campaigns: out, total, insights: insights(out) };
}

// Plain words about what the numbers say — the few things worth acting on.
export function insights(campaigns) {
  const out = [];
  for (const c of campaigns) {
    if (!c.campaign_id) continue;
    if (c.cost >= 100 && c.leads === 0) out.push({ kind: 'warn', text: `${c.campaign_name} spent $${c.cost.toFixed(0)} and brought no leads — check its keywords and landing page, or pause it.` });
    if (c.leads >= 3 && c.samples === 0 && c.qualified === 0) out.push({ kind: 'info', text: `${c.campaign_name} brings leads (${c.leads}) but none has qualified yet — are they the right buyers?` });
    if (c.customers > 0 && c.roas != null && c.roas >= 3) out.push({ kind: 'ok', text: `${c.campaign_name} returns $${c.roas.toFixed(1)} for every $1 — it could take more budget.` });
  }
  const withLeads = campaigns.filter((c) => c.campaign_id && c.cost_per_lead != null);
  if (withLeads.length >= 2) {
    const best = withLeads.reduce((a, b) => (a.cost_per_lead <= b.cost_per_lead ? a : b));
    out.push({ kind: 'ok', text: `Cheapest leads: ${best.campaign_name}, at $${best.cost_per_lead.toFixed(0)} each.` });
  }
  return out;
}

/** Search terms: what brings business, and what spends without bringing any. */
export async function searchTerms() {
  const rows = await all(`SELECT * FROM ads_search_terms ORDER BY clicks DESC, cost DESC LIMIT 300`);
  return {
    terms: rows,
    // Clicks and money with nothing to show: candidates for a negative keyword.
    wasted: rows.filter((t) => t.conversions === 0 && t.clicks >= 5 && t.cost >= 10).slice(0, 25),
    // Terms that convert and are not a keyword of their own yet — worth adding.
    winners: rows.filter((t) => t.conversions > 0).sort((a, b) => b.conversions - a.conversions).slice(0, 25),
    synced_at: rows[0]?.synced_at || null,
  };
}

/**
 * Send again what went in the last 30 days — after the conversion actions in
 * Google Ads were missing or misnamed, say. Google keeps one conversion per
 * click, action and time, so one it already has is not counted twice.
 */
export async function resendRecent() {
  return (await run(`UPDATE ads_conversions SET status = 'pending', sent_at = NULL WHERE status = 'sent' AND sent_at >= datetime('now', '-30 days')`)).changes;
}

export async function recentConversions() {
  return all(
    `SELECT a.*, c.name AS company FROM ads_conversions a JOIN customers c ON c.id = a.customer_id ORDER BY a.id DESC LIMIT 100`
  );
}
