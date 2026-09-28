// Google Analytics, pulled — the Worker port of server/src/ga4.js. The token
// and report code is the same word for word (both runtimes have WebCrypto and
// fetch); only the D1 calls are async. The key file is the one uploaded on
// Marketing → Website (keys.js), unless the wrangler secret
// GA_SERVICE_ACCOUNT_JSON is set, which wins.
import { get, run } from './db.js';
import { today } from './validate.js';
import { setting, setSetting } from './notify.js';
import * as keys from './keys.js';

const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATA_URL = 'https://analyticsdata.googleapis.com/v1beta';

/* ------------------------------------------------ the service account key */

/** A downloaded key file's contents as the account, or null if it is not one. */
export function parseAccount(raw) {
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

// The Worker's secret wins; otherwise the key uploaded on Marketing → Website.
export async function serviceAccount() {
  const raw = await keys.keyValue('ga_service_account');
  return raw ? parseAccount(raw) : null;
}

/** Whether the key's private half can actually sign — a pasted or cut-short file cannot. */
export async function canSign(account) {
  try {
    await importPrivateKey(account.private_key);
    return true;
  } catch {
    return false;
  }
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (text) => b64url(new TextEncoder().encode(text));

async function importPrivateKey(pem) {
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

/** A signed JWT for the service account, exchanged for a one-hour token. */
export async function accessToken(account, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64urlText(JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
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

export async function runReport(token, propertyId, body, fetchImpl = fetch) {
  const res = await fetchImpl(`${DATA_URL}/properties/${propertyId}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Google Analytics answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// Rows as plain objects, keyed by dimension and metric name.
export function tidy(report) {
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
export function reportsFor(todayISO) {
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

export function monthsAgo(todayISO, n) {
  const [y, m] = todayISO.split('-').map(Number);
  const total = y * 12 + (m - 1) - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

/** Top sources as the page shows them: "Organic Search 52%, Direct 27%, …". */
export function sourcesLine(rows) {
  const total = rows.reduce((s, r) => s + r.sessions, 0);
  if (!total) return null;
  return rows.sort((a, b) => b.sessions - a.sessions).slice(0, 4)
    .map((r) => `${r.sessionDefaultChannelGroup} ${Math.round((r.sessions / total) * 100)}%`).join(', ');
}

/* --------------------------------------------------------------- storing */

export async function storeMonths(rows, sourceRows) {
  const bySource = new Map();
  for (const r of sourceRows) {
    const key = ym(r.yearMonth);
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(r);
  }
  const months = [];
  for (const r of rows) {
    const month = ym(r.yearMonth);
    months.push(month);
    const sources = sourcesLine(bySource.get(month) || []);
    // A person's notes and report link stay; the figures are Google's.
    await run(
      `INSERT INTO web_reports (month, users, sessions, views, engagement_rate, key_events, top_sources, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT (month) DO UPDATE SET users = excluded.users, sessions = excluded.sessions, views = excluded.views,
         engagement_rate = excluded.engagement_rate, key_events = excluded.key_events,
         top_sources = COALESCE(excluded.top_sources, web_reports.top_sources), updated_by = NULL, updated_at = excluded.updated_at`,
      month, r.activeUsers, r.sessions, r.screenPageViews, Math.round(r.engagementRate * 1000) / 10, r.keyEvents, sources
    );
  }
  return months;
}

export async function storeDaily(rows) {
  for (const r of rows) {
    await run(
      `INSERT INTO web_daily (date, users, sessions, views, key_events, synced_at) VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT (date) DO UPDATE SET users = excluded.users, sessions = excluded.sessions, views = excluded.views, key_events = excluded.key_events, synced_at = excluded.synced_at`,
      ymd(r.date), r.activeUsers, r.sessions, r.screenPageViews, r.keyEvents
    );
  }
}

export async function storePages(rows) {
  const months = new Set(rows.map((r) => ym(r.yearMonth)));
  for (const month of months) await run('DELETE FROM web_pages WHERE month = ?', month);
  const perMonth = new Map();
  for (const r of rows) {
    const month = ym(r.yearMonth);
    const n = (perMonth.get(month) || 0) + 1;
    if (n > 15) continue; // the top 15 of each month is plenty
    perMonth.set(month, n);
    await run('INSERT INTO web_pages (month, path, views, key_events) VALUES (?, ?, ?, ?)', month, r.pagePath, r.screenPageViews, r.keyEvents);
  }
}

/* ------------------------------------------------------------- the sync */

export async function status() {
  const account = await serviceAccount();
  const propertyId = await setting('ga_property_id');
  const last = await get(`SELECT * FROM sync_runs WHERE source = 'ga4' ORDER BY id DESC LIMIT 1`);
  return {
    configured: !!account && !!propertyId,
    account_email: account ? account.client_email : null,
    key_source: account ? await keys.keySource('ga_service_account') : null,
    property_id: propertyId || null,
    last_run: last || null,
  };
}

/**
 * Pull everything. Returns what it stored; records the run either way and
 * never throws past its caller's boundary — a failed pull is a log line, not
 * a broken morning.
 */
export async function sync({ fetchImpl = fetch } = {}) {
  const account = await serviceAccount();
  const propertyId = await setting('ga_property_id');
  if (!account || !propertyId) {
    const message = !account ? 'No Google key file is set — upload it on Marketing → Website' : 'No GA4 property id is set';
    await run(`INSERT INTO sync_runs (source, ok, message) VALUES ('ga4', 0, ?)`, message);
    return { ok: false, message };
  }
  try {
    const token = await accessToken(account, fetchImpl);
    const reports = reportsFor(today());
    const [months, sources, daily, pages] = await Promise.all(
      ['months', 'sources', 'daily', 'pages'].map((k) => runReport(token, propertyId, reports[k], fetchImpl).then(tidy))
    );
    const stored = await storeMonths(months, sources);
    await storeDaily(daily);
    await storePages(pages);
    const message = `${stored.length} months, ${daily.length} days, ${pages.length} page rows`;
    await run(`INSERT INTO sync_runs (source, ok, message) VALUES ('ga4', 1, ?)`, message);
    return { ok: true, message, months: stored };
  } catch (err) {
    await run(`INSERT INTO sync_runs (source, ok, message) VALUES ('ga4', 0, ?)`, String(err.message).slice(0, 500));
    return { ok: false, message: err.message };
  }
}

export const setPropertyId = (id, userId) => setSetting('ga_property_id', String(id || '').trim(), userId);
