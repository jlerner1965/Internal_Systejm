// Google Analytics, pulled — so nobody copies figures in by hand.
//
// A Google Cloud service account (a JSON key file, given Viewer access on the
// GA4 property) lets this read the Data API. Every run brings the last 13
// months by month into web_reports (the same rows the Marketing page shows
// and a person could still edit), the last 90 days by day into web_daily, and
// each month's top pages into web_pages. Runs on the morning schedule
// (index.js on Express, the Worker cron), and on demand from the page.
//
// Configuration: the key file, uploaded on Marketing → Website (keys.js) or
// set on the server as GA_SERVICE_ACCOUNT_JSON (its contents) or
// GA_SERVICE_ACCOUNT_FILE (its path), which wins; the property id is a
// setting on the same page, because it is not a secret.
//
// Or no key file at all: many Google organisations block them (the policy
// iam.managed.disableServiceAccountKeyCreation; key creation is off by
// default in organisations made since May 2024). Then a Google Apps Script,
// run as a person who can see the property, reads the same four reports and
// sends them here — see "the Google script" below.
//
// The token and report code is shared with worker/src/ga4.js word for word —
// both runtimes have WebCrypto and fetch — only the database calls differ.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { get, all, run, tx } = require('./db');
const { today, addDays } = require('./validate');
const { setting, setSetting } = require('./notify');
const keys = require('./keys');

const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATA_URL = 'https://analyticsdata.googleapis.com/v1beta';

/* ------------------------------------------------ the service account key */

/** A downloaded key file's contents as the account, or null if it is not one. */
function parseAccount(raw) {
  try {
    const key = JSON.parse(raw);
    if (!key || typeof key !== 'object') return null;
    if (key.type !== undefined && key.type !== 'service_account') return null;
    return typeof key.client_email === 'string' && key.client_email.includes('@')
      && typeof key.private_key === 'string' && key.private_key.includes('PRIVATE KEY') ? key : null;
  } catch {
    return null;
  }
}

function serverKey(env) {
  if (env.GA_SERVICE_ACCOUNT_JSON) return env.GA_SERVICE_ACCOUNT_JSON;
  if (env.GA_SERVICE_ACCOUNT_FILE) {
    try { return fs.readFileSync(env.GA_SERVICE_ACCOUNT_FILE, 'utf8'); } catch { return null; }
  }
  return null;
}

// The server's key wins; otherwise the one uploaded on Marketing → Website.
function serviceAccount(env = process.env) {
  const raw = serverKey(env) || keys.stored('ga_service_account');
  return raw ? parseAccount(raw) : null;
}

const keySource = (env = process.env) => (serverKey(env) ? 'server' : keys.stored('ga_service_account') ? 'app' : null);

/** Whether the key's private half can actually sign — a pasted or cut-short file cannot. */
async function canSign(account) {
  try {
    await importPrivateKey(account.private_key);
    return true;
  } catch {
    return false;
  }
}

const b64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function importPrivateKey(pem) {
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(Buffer.from(body, 'base64'));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

/** A signed JWT for the service account, exchanged for a one-hour token. */
async function accessToken(account, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
  const key = await importPrivateKey(account.private_key);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const assertion = `${header}.${claims}.${b64url(signature)}`;
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  if (!res.ok) throw new Error(`Google refused the sign-in (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).access_token;
}

/* ---------------------------------------------------------- the reports */

async function runReport(token, propertyId, body, fetchImpl = fetch) {
  const res = await fetchImpl(`${DATA_URL}/properties/${propertyId}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Google Analytics answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

const MAX_VALUE = 1000; // GA4 keeps a page's address to 1000 characters

// Rows as plain objects, keyed by dimension and metric name.
function tidy(report) {
  const dims = (report.dimensionHeaders || []).map((h) => h.name);
  const mets = (report.metricHeaders || []).map((h) => h.name);
  return (report.rows || []).map((r) => {
    const out = {};
    dims.forEach((d, i) => { out[d] = String(r.dimensionValues[i].value).slice(0, MAX_VALUE); });
    mets.forEach((m, i) => { out[m] = Number(r.metricValues[i].value); });
    return out;
  });
}

const METRICS = ['activeUsers', 'sessions', 'screenPageViews', 'engagementRate', 'keyEvents'].map((name) => ({ name }));
const ym = (yearMonth) => `${yearMonth.slice(0, 4)}-${yearMonth.slice(4, 6)}`;
const ymd = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/** The four reports one sync needs, as request bodies. */
function reportsFor(todayISO) {
  return {
    months: { dateRanges: [{ startDate: monthsAgo(todayISO, 12), endDate: 'today' }], dimensions: [{ name: 'yearMonth' }], metrics: METRICS },
    sources: { dateRanges: [{ startDate: monthsAgo(todayISO, 12), endDate: 'today' }], dimensions: [{ name: 'yearMonth' }, { name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }] },
    daily: { dateRanges: [{ startDate: '90daysAgo', endDate: 'today' }], dimensions: [{ name: 'date' }], metrics: [{ name: 'activeUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }, { name: 'keyEvents' }] },
    pages: {
      dateRanges: [{ startDate: monthsAgo(todayISO, 1), endDate: 'today' }], dimensions: [{ name: 'yearMonth' }, { name: 'pagePath' }],
      metrics: [{ name: 'screenPageViews' }, { name: 'keyEvents' }], orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 200,
    },
  };
}

function monthsAgo(todayISO, n) {
  const [y, m] = todayISO.split('-').map(Number);
  const total = y * 12 + (m - 1) - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

/** Top sources as the page shows them: "Organic Search 52%, Direct 27%, …". */
function sourcesLine(rows) {
  const total = rows.reduce((s, r) => s + r.sessions, 0);
  if (!total) return null;
  return rows.sort((a, b) => b.sessions - a.sessions).slice(0, 4)
    .map((r) => `${r.sessionDefaultChannelGroup} ${Math.round((r.sessions / total) * 100)}%`).join(', ');
}

/* --------------------------------------------------------------- storing */

// One statement per table, rows passed as JSON (json_each): D1 counts every
// statement — a batch too — against 50 per request on the Free plan, and a
// pull is 13 months, 90 days and the top pages.
const MONTHS_SQL = `
  INSERT INTO web_reports (month, users, sessions, views, engagement_rate, key_events, top_sources, updated_at)
  SELECT json_extract(value, '$.month'), json_extract(value, '$.users'), json_extract(value, '$.sessions'),
         json_extract(value, '$.views'), json_extract(value, '$.engagement_rate'), json_extract(value, '$.key_events'),
         json_extract(value, '$.top_sources'), datetime('now')
    FROM json_each(?) WHERE true
  ON CONFLICT (month) DO UPDATE SET users = excluded.users, sessions = excluded.sessions, views = excluded.views,
    engagement_rate = excluded.engagement_rate, key_events = excluded.key_events,
    top_sources = COALESCE(excluded.top_sources, web_reports.top_sources), updated_by = NULL, updated_at = excluded.updated_at`;
const DAILY_SQL = `
  INSERT INTO web_daily (date, users, sessions, views, key_events, synced_at)
  SELECT json_extract(value, '$.date'), json_extract(value, '$.users'), json_extract(value, '$.sessions'),
         json_extract(value, '$.views'), json_extract(value, '$.key_events'), datetime('now')
    FROM json_each(?) WHERE true
  ON CONFLICT (date) DO UPDATE SET users = excluded.users, sessions = excluded.sessions, views = excluded.views,
    key_events = excluded.key_events, synced_at = excluded.synced_at`;
const PAGES_DELETE_SQL = 'DELETE FROM web_pages WHERE month IN (SELECT value FROM json_each(?))';
const PAGES_SQL = `
  INSERT INTO web_pages (month, path, views, key_events)
  SELECT json_extract(value, '$.month'), json_extract(value, '$.path'), json_extract(value, '$.views'), json_extract(value, '$.key_events')
    FROM json_each(?)`;

function storeMonths(rows, sourceRows) {
  const bySource = new Map();
  for (const r of sourceRows) {
    const key = ym(r.yearMonth);
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(r);
  }
  // A person's notes and report link stay; the figures are Google's.
  const months = rows.map((r) => ({
    month: ym(r.yearMonth), users: r.activeUsers, sessions: r.sessions, views: r.screenPageViews,
    engagement_rate: Math.round(r.engagementRate * 1000) / 10, key_events: r.keyEvents,
    top_sources: sourcesLine(bySource.get(ym(r.yearMonth)) || []),
  }));
  if (months.length) run(MONTHS_SQL, JSON.stringify(months));
  return months.map((m) => m.month);
}

function storeDaily(rows) {
  const days = rows.map((r) => ({ date: ymd(r.date), users: r.activeUsers, sessions: r.sessions, views: r.screenPageViews, key_events: r.keyEvents }));
  if (days.length) run(DAILY_SQL, JSON.stringify(days));
}

function storePages(rows) {
  const perMonth = new Map();
  const seen = new Set();
  const keep = [];
  for (const r of rows) {
    const month = ym(r.yearMonth);
    if (seen.has(month + r.pagePath)) continue; // a page is in a month once
    seen.add(month + r.pagePath);
    const n = (perMonth.get(month) || 0) + 1;
    perMonth.set(month, n);
    if (n <= 15) keep.push({ month, path: r.pagePath, views: r.screenPageViews, key_events: r.keyEvents }); // the top 15 of each month is plenty
  }
  if (!perMonth.size) return;
  // Together: a month's pages are never left half replaced.
  tx(() => {
    run(PAGES_DELETE_SQL, JSON.stringify([...perMonth.keys()]));
    run(PAGES_SQL, JSON.stringify(keep));
  });
}

/* ------------------------------------------------------ the Google script */

// Google Analytics without a key file. A Google Apps Script
// (client/src/analyticsScript.js; the page hands it over, key included) runs
// at script.google.com as whoever set it up, and calls /api/ga4/push once a
// day with its own key:
//
//   GET  — the property id and the four report requests (reportsFor), so
//          the script stays the same when the reports change.
//   POST — Google's answers, stored exactly as a pull with the key file
//          stores them, and the Google account it read them as.

/** The script's key: made the first time a manager opens the setup. */
function scriptKey(create = true) {
  let k = keys.stored('ga_script_key');
  if (!k && create) {
    k = crypto.randomBytes(24).toString('base64url');
    keys.setKey('ga_script_key', k, null);
  }
  return k;
}
function rotateScriptKey(userId) {
  const k = crypto.randomBytes(24).toString('base64url');
  keys.setKey('ga_script_key', k, userId);
  return k;
}
/** Stop taking the script's calls: its key goes, and the account it sent as. What it sent stays. */
function disconnectScript() {
  keys.clearKey('ga_script_key');
  run(`DELETE FROM settings WHERE key = 'ga_script_account'`);
}

/** GET /api/ga4/push — what the script is to read. */
const pushRequest = () => ({ property_id: setting('ga_property_id') || null, reports: reportsFor(today()) });

const REPORTS = ['months', 'sources', 'daily', 'pages'];
const MAX_ROWS = 5000; // a pull asks for a few hundred
// Every run the script sends says so; a key-file pull never does.
const FROM_SCRIPT = 'from the Google script';
const fromScript = (r) => !!r && String(r.message).includes(FROM_SCRIPT);
const FORMAT = { yearMonth: /^\d{4}(0[1-9]|1[0-2])$/, date: /^\d{4}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/ };
const isValue = (v) => (typeof v === 'string' || typeof v === 'number') && v !== '' && Number.isFinite(Number(v));
const isDay = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).toISOString().slice(0, 10).replace(/-/g, '') === d;

// The dates each report asks for (reportsFor), as Google writes them — with a
// day or a month to spare for a property whose clock is ahead of California's.
// Nothing outside them is stored: a pull with the key file never touches it.
function spans(todayISO) {
  const month = (iso) => iso.slice(0, 7).replace('-', '');
  const next = month(monthsAgo(todayISO, -1));
  const year = { yearMonth: [month(monthsAgo(todayISO, 12)), next] };
  return {
    months: year, sources: year,
    daily: { date: [addDays(todayISO, -91).replace(/-/g, ''), addDays(todayISO, 1).replace(/-/g, '')] },
    pages: { yearMonth: [month(monthsAgo(todayISO, 1)), next] },
  };
}

// A dimension's value as Google writes it: a month or a day, only one asked for.
function fits(name, value, span) {
  if (typeof value !== 'string') return false;
  if (!FORMAT[name]) return true;
  const [from, to] = span[name];
  return FORMAT[name].test(value) && value >= from && value <= to && (name !== 'date' || isDay(value));
}

/**
 * One report as the script sent it, as rows (tidy) — or the reason it is not
 * one: a runReport answer with exactly the dimensions and metrics that were
 * asked for, each where it belongs. Rows that do not fit are left out; at
 * most MAX_ROWS are read.
 */
function scriptRows(report, asked, span) {
  if (!report || typeof report !== 'object' || !Array.isArray(report.dimensionHeaders) || !Array.isArray(report.metricHeaders)
    || !(report.rows === undefined || Array.isArray(report.rows))) {
    return { error: 'not a Google Analytics report' };
  }
  const names = (list) => (list.every((h) => h && typeof h === 'object' && typeof h.name === 'string') ? list.map((h) => h.name) : null);
  const dims = names(report.dimensionHeaders);
  const mets = names(report.metricHeaders);
  if (!dims || !mets) return { error: 'not a Google Analytics report' };
  const want = { dims: asked.dimensions.map((x) => x.name), mets: asked.metrics.map((x) => x.name) };
  const missing = [...want.dims.filter((n) => !dims.includes(n)), ...want.mets.filter((n) => !mets.includes(n))];
  if (missing.length) return { error: `it has no ${missing.join(', ')}` };
  // All there, so the same count means nothing else and nothing twice.
  if (dims.length !== want.dims.length || mets.length !== want.mets.length) return { error: 'it has more than was asked for' };
  // Each month, day, source or page once, the first: Google never repeats one,
  // and every month row carries its sources line, so repeats would multiply it.
  const seen = new Set();
  const once = (r) => {
    const k = r.dimensionValues.map((v) => v.value).join('\n');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  const rows = (report.rows || []).slice(0, MAX_ROWS).filter((r) => r && Array.isArray(r.dimensionValues) && Array.isArray(r.metricValues)
    && r.dimensionValues.length === dims.length && r.metricValues.length === mets.length
    && dims.every((d, i) => fits(d, r.dimensionValues[i]?.value, span))
    && r.metricValues.every((m) => isValue(m?.value)) && once(r));
  return { rows: tidy({ dimensionHeaders: dims.map((name) => ({ name })), metricHeaders: mets.map((name) => ({ name })), rows }) };
}

/**
 * POST /api/ga4/push — what the script read, stored as a pull with the key
 * file would store it (unknown reports are ignored), and a run recorded
 * either way. One report that failed in Google leaves the others stored.
 */
function receive(body) {
  const b = body && typeof body === 'object' ? body : {};
  const sent = b.reports && typeof b.reports === 'object' ? b.reports : {};
  const errors = (Array.isArray(b.errors) ? b.errors : []).filter((e) => typeof e === 'string' && e.trim()).slice(0, 20).map((e) => e.trim().slice(0, 300));
  const day = today();
  const asked = reportsFor(day);
  const span = spans(day);
  const got = {};
  for (const name of REPORTS) {
    if (sent[name] === undefined) continue;
    const r = scriptRows(sent[name], asked[name], span[name]);
    if (r.error) errors.push(`The ${name} report: ${r.error}`);
    else got[name] = r.rows;
  }
  if (!Object.keys(got).length && !errors.length) errors.push('No reports came');
  let months = [];
  try {
    if (got.months) months = storeMonths(got.months, got.sources || []);
    if (got.daily) storeDaily(got.daily);
    if (got.pages) storePages(got.pages);
  } catch (err) {
    // Never silent: the run says so, and so does the script's log.
    errors.unshift(`The figures could not be stored: ${String(err.message).slice(0, 200)}`);
  }
  const message = `${months.length} months, ${(got.daily || []).length} days, ${(got.pages || []).length} page rows, ${FROM_SCRIPT}`
    + (errors.length ? ` · ${errors.length} problem${errors.length === 1 ? '' : 's'}: ${errors[0]}` : '');
  run(`INSERT INTO sync_runs (source, ok, message) VALUES ('ga4', ?, ?)`, errors.length ? 0 : 1, message.slice(0, 500));
  // The Google account it read as; Google leaves it blank in some organisations.
  // After the run, so the script's run is never newer than this (connectedBy).
  const email = typeof b.account === 'string' && /^[^\s@]+@[^\s@]+$/.test(b.account.trim()) ? b.account.trim().slice(0, 200) : null;
  setSetting('ga_script_account', email || 'unknown', null);
  return { ok: !errors.length, message };
}

/* ------------------------------------------------------------- the sync */

// How it is connected: 'script' once the Google script has sent anything
// (and it, not the key file, sent the latest run), 'key' with a key file.
function connectedBy(hasKey, script, last) {
  if (script && (!hasKey || !last || script.updated_at >= last.ran_at)) return 'script';
  return hasKey ? 'key' : null;
}
const SCRIPT_SQL = `SELECT value, updated_at FROM settings WHERE key = 'ga_script_account'`;
const LAST_SQL = `SELECT * FROM sync_runs WHERE source = 'ga4' ORDER BY id DESC LIMIT 1`;
const KEY_RUN_SQL = `SELECT * FROM sync_runs WHERE source = 'ga4' AND message NOT LIKE '%${FROM_SCRIPT}%' ORDER BY id DESC LIMIT 1`;

function status(env = process.env) {
  const account = serviceAccount(env);
  const propertyId = setting('ga_property_id');
  const latest = get(LAST_SQL);
  const script = get(SCRIPT_SQL);
  const mode = connectedBy(!!account, script, latest);
  // With the key file, only its own runs count: after moving from the script,
  // the script's last good run says nothing of whether the key works.
  const last = mode === 'key' && fromScript(latest) ? get(KEY_RUN_SQL) : latest;
  return {
    configured: !!propertyId && (!!account || mode === 'script'),
    mode,
    account_email: account ? account.client_email : null,
    key_source: account ? keySource(env) : null,
    script_account: script?.value.includes('@') ? script.value : null,
    property_id: propertyId || null,
    last_run: last || null,
  };
}

// Why a pull with no key file does nothing when the script is connected:
// the script runs by itself, and a failed run here would hide how it does.
const SCRIPT_RUNS_ITSELF = 'Google Analytics comes in through the Google script, which runs by itself every morning — to run it now, open it at script.google.com and run setUp';

/**
 * Pull everything. Returns what it stored; records the run either way and
 * never throws past its caller's boundary — a failed pull is a log line, not
 * a broken morning.
 */
async function sync({ env = process.env, fetchImpl = fetch } = {}) {
  const account = serviceAccount(env);
  const propertyId = setting('ga_property_id');
  if (!account && get(SCRIPT_SQL)) return { ok: false, message: SCRIPT_RUNS_ITSELF };
  if (!account || !propertyId) {
    const message = !account ? 'No Google key file is set — upload it on Marketing → Website' : 'No GA4 property id is set';
    run(`INSERT INTO sync_runs (source, ok, message) VALUES ('ga4', 0, ?)`, message);
    return { ok: false, message };
  }
  try {
    const token = await accessToken(account, fetchImpl);
    const reports = reportsFor(today());
    const [months, sources, daily, pages] = await Promise.all(
      ['months', 'sources', 'daily', 'pages'].map((k) => runReport(token, propertyId, reports[k], fetchImpl).then(tidy))
    );
    const stored = storeMonths(months, sources);
    storeDaily(daily);
    storePages(pages);
    const message = `${stored.length} months, ${daily.length} days, ${pages.length} page rows`;
    run(`INSERT INTO sync_runs (source, ok, message) VALUES ('ga4', 1, ?)`, message);
    return { ok: true, message, months: stored };
  } catch (err) {
    run(`INSERT INTO sync_runs (source, ok, message) VALUES ('ga4', 0, ?)`, String(err.message).slice(0, 500));
    return { ok: false, message: err.message };
  }
}

const hoursSince = (utc) => (Date.now() - Date.parse(`${String(utc).replace(' ', 'T')}Z`)) / 36e5;

/**
 * The morning's pull, with a key file — not while the Google script is
 * sending (its latest run, in the last 36 hours, went through), or the two
 * would take turns on the page. A script that only sends problems does not
 * hold a working key file back. With no key file it does nothing, quietly.
 */
function morningPull(options = {}) {
  if (!serviceAccount(options.env)) return null;
  const last = get(LAST_SQL);
  if (get(SCRIPT_SQL) && fromScript(last) && last.ok && hoursSince(last.ran_at) < 36) return null;
  return sync(options);
}

const setPropertyId = (id, userId) => setSetting('ga_property_id', String(id || '').trim(), userId);

module.exports = {
  parseAccount, canSign, keySource, serviceAccount, accessToken, runReport, tidy, reportsFor, monthsAgo, sourcesLine, status, sync, morningPull, setPropertyId,
  storeMonths, storeDaily, storePages, scriptKey, rotateScriptKey, disconnectScript, pushRequest, receive, MAX_ROWS,
};
