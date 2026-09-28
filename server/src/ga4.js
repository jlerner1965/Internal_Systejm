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
// The token and report code is shared with worker/src/ga4.js word for word —
// both runtimes have WebCrypto and fetch — only the database calls differ.
const fs = require('node:fs');
const { get, all, run } = require('./db');
const { today } = require('./validate');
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

// Rows as plain objects, keyed by dimension and metric name.
function tidy(report) {
  const dims = (report.dimensionHeaders || []).map((h) => h.name);
  const mets = (report.metricHeaders || []).map((h) => h.name);
  return (report.rows || []).map((r) => {
    const out = {};
    dims.forEach((d, i) => { out[d] = r.dimensionValues[i].value; });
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
  const keep = [];
  for (const r of rows) {
    const month = ym(r.yearMonth);
    const n = (perMonth.get(month) || 0) + 1;
    perMonth.set(month, n);
    if (n <= 15) keep.push({ month, path: r.pagePath, views: r.screenPageViews, key_events: r.keyEvents }); // the top 15 of each month is plenty
  }
  if (!perMonth.size) return;
  run(PAGES_DELETE_SQL, JSON.stringify([...perMonth.keys()]));
  run(PAGES_SQL, JSON.stringify(keep));
}

/* ------------------------------------------------------------- the sync */

function status(env = process.env) {
  const account = serviceAccount(env);
  const last = get(`SELECT * FROM sync_runs WHERE source = 'ga4' ORDER BY id DESC LIMIT 1`);
  return {
    configured: !!account && !!setting('ga_property_id'),
    account_email: account ? account.client_email : null,
    key_source: account ? keySource(env) : null,
    property_id: setting('ga_property_id') || null,
    last_run: last || null,
  };
}

/**
 * Pull everything. Returns what it stored; records the run either way and
 * never throws past its caller's boundary — a failed pull is a log line, not
 * a broken morning.
 */
async function sync({ env = process.env, fetchImpl = fetch } = {}) {
  const account = serviceAccount(env);
  const propertyId = setting('ga_property_id');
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

const setPropertyId = (id, userId) => setSetting('ga_property_id', String(id || '').trim(), userId);

module.exports = { parseAccount, canSign, keySource, serviceAccount, accessToken, runReport, tidy, reportsFor, monthsAgo, sourcesLine, status, sync, setPropertyId, storeMonths, storeDaily, storePages };
