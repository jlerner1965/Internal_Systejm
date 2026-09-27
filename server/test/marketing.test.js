// Marketing — the website's monthly Google Analytics figures, and Google Ads
// campaigns with their monthly results.
//
// What matters: marketing (a staff role) can keep these records while only a
// manager deletes them; a month or a campaign-month is entered once; the
// figures are the kind the reports actually contain; links cannot run script;
// a campaign's history cannot be deleted from under it; and ad spend is set
// against what Expenses actually approved for Google.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-marketing-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');

const { app } = require('../src/app');
const { run, get } = require('../src/db');

let base, server, shane, andrew;

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  const call = async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const type = r.headers.get('content-type') || '';
    return { status: r.status, type, body: type.includes('json') ? await r.json() : await r.text() };
  };
  return call;
}

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  shane = await login('shane'); // manager
  andrew = await login('andrew'); // staff — marketing
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

const september = {
  month: '2026-09', users: 1840, sessions: 2415, views: 6120, engagement_rate: 58.4, key_events: 23,
  top_sources: 'Organic search 52%, Direct 27%, Referral 12%', notes: 'Aquaculture page up after the trade expo.',
};

// ---- website reports ---------------------------------------------------------

test('marketing adds and edits the website report; only a manager deletes one', async () => {
  const r = await andrew('POST', '/marketing/web-reports', september);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.users, 1840);
  assert.equal(r.body.engagement_rate, 58.4);
  const edited = await andrew('PUT', `/marketing/web-reports/${r.body.id}`, { ...september, key_events: 25 });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.key_events, 25);

  const scratch = await andrew('POST', '/marketing/web-reports', { month: '2026-01' });
  assert.equal((await andrew('DELETE', `/marketing/web-reports/${scratch.body.id}`)).status, 403);
  assert.equal((await shane('DELETE', `/marketing/web-reports/${scratch.body.id}`)).status, 200);
});

test('a month has one report — the second is a conflict, not a copy', async () => {
  const r = await andrew('POST', '/marketing/web-reports', { month: '2026-09' });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'That month already has a report — edit it instead');
});

test('a report holds the kind of figures Analytics reports', async () => {
  const bad = [
    [{ month: '2026-13' }, /Month/],
    [{ month: 'September' }, /Month/],
    [{ month: '2026-08', users: -1 }, /Users must be a whole number/],
    [{ month: '2026-08', sessions: 12.5 }, /Sessions must be a whole number/],
    [{ month: '2026-08', views: '400' }, /Views must be a whole number/],
    [{ month: '2026-08', key_events: -3 }, /Key events/],
    [{ month: '2026-08', engagement_rate: 120 }, /between 0 and 100/],
  ];
  for (const [body, message] of bad) {
    const r = await andrew('POST', '/marketing/web-reports', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, message);
  }
  // A figure GA did not report stays empty rather than becoming zero.
  const partial = await andrew('POST', '/marketing/web-reports', { month: '2026-08', users: 1500, sessions: '', views: null });
  assert.equal(partial.status, 201, JSON.stringify(partial.body));
  assert.equal(partial.body.sessions, null);
  assert.equal(partial.body.views, null);
});

test('a report links to Google safely, and carries its exported file from the vault', async () => {
  const csv = Buffer.from('Month,Active users,Sessions\n2026-07,1320,1790\n').toString('base64');
  const filed = await andrew('POST', '/documents/upload', {
    title: 'Website report — July 2026', filename: 'ga4-july.csv', file_base64: csv, file_format: 'csv',
  });
  assert.equal(filed.status, 200, `the vault takes a CSV export: ${JSON.stringify(filed.body)}`);

  const r = await andrew('POST', '/marketing/web-reports', {
    month: '2026-07', users: 1320, report_url: 'analytics.google.com/analytics/web/#/p123456/reports', document_id: filed.body.id,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.report_url, 'https://analytics.google.com/analytics/web/#/p123456/reports');
  const row = (await andrew('GET', '/marketing/web-reports')).body.find((w) => w.month === '2026-07');
  assert.equal(row.document_title, 'Website report — July 2026');
  assert.equal(row.document_format, 'csv');
  assert.equal(row.updated_by_name, 'Andrew (Marketing)');

  const file = await andrew('GET', `/documents/${filed.body.id}/file`);
  assert.equal(file.status, 200);
  assert.match(file.type, /^text\/csv/);
  assert.match(file.body, /Active users/);

  for (const url of ['javascript:alert(1)', 'data:text/html,<b>x</b>']) {
    const refused = await andrew('POST', '/marketing/web-reports', { month: '2026-06', report_url: url });
    assert.equal(refused.status, 400, url);
  }
  const login = await andrew('POST', '/marketing/web-reports', { month: '2026-06', report_url: 'https://me:pw@analytics.google.com' });
  assert.match(login.body.error, /never store a password/);
  const missing = await andrew('POST', '/marketing/web-reports', { month: '2026-06', document_id: 999999 });
  assert.equal(missing.body.error, 'That report file is not in Documents');
});

// ---- Google Ads campaigns ------------------------------------------------------

test('marketing sets up a campaign; its name, status, budget and landing page are checked', async () => {
  const r = await andrew('POST', '/marketing/campaigns', {
    name: 'Aquaculture — search', status: 'active', monthly_budget: 1500, start_date: '2026-09-01',
    goal: 'Quote requests from aquaculture buyers', landing_page: 'aragocorminerals.com/aquaculture', owner: 'Andrew',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.landing_page, 'https://aragocorminerals.com/aquaculture');
  global.aquaId = r.body.id;

  const bad = [
    [{ status: 'active' }, /name is required/],
    [{ name: 'X', status: 'enabled' }, /planned, active, paused or ended/],
    [{ name: 'X', status: 'active', monthly_budget: -5 }, /Monthly budget/],
    [{ name: 'X', status: 'active', start_date: '09/01/2026' }, /Start date/],
    [{ name: 'X', status: 'active', landing_page: 'javascript:alert(1)' }, /Landing page must be a web address/],
  ];
  for (const [body, message] of bad) {
    const refused = await andrew('POST', '/marketing/campaigns', body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match(refused.body.error, message);
  }
  const dup = await andrew('POST', '/marketing/campaigns', { name: 'Aquaculture — search', status: 'planned' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error, 'A campaign with that name already exists');
  // Capitals do not make it another campaign.
  const shouted = await andrew('POST', '/marketing/campaigns', { name: 'AQUACULTURE — SEARCH', status: 'planned' });
  assert.equal(shouted.status, 409);
});

test('a month of results is checked the way the Ads report is laid out', async () => {
  const ok = { campaign_id: global.aquaId, month: '2026-09', impressions: 18200, clicks: 412, cost: 1284.37, conversions: 9.5 };
  const r = await andrew('POST', '/marketing/ad-results', ok);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.conversions, 9.5, 'Google credits fractions of a conversion');

  const swapped = await andrew('POST', '/marketing/ad-results', { ...ok, month: '2026-10', impressions: 412, clicks: 18200 });
  assert.equal(swapped.status, 400);
  assert.match(swapped.body.error, /more than impressions/);

  for (const [body, message] of [
    [{ ...ok, month: '2026-10', campaign_id: 999999 }, /Choose the campaign/],
    [{ ...ok, month: '2026-10', impressions: 1.5 }, /Impressions must be a whole number/],
    [{ ...ok, month: '2026-10', cost: -1 }, /Cost must be a number/],
    [{ ...ok, month: '2026-10', conversions: -2 }, /Conversions must be a number/],
    [{ ...ok, month: '10/2026' }, /Month/],
  ]) {
    const refused = await andrew('POST', '/marketing/ad-results', body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match(refused.body.error, message);
  }

  const again = await andrew('POST', '/marketing/ad-results', ok);
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'That campaign already has results for that month — edit them instead');
});

test('the campaign list carries its totals and latest month', async () => {
  await andrew('POST', '/marketing/ad-results', {
    campaign_id: global.aquaId, month: '2026-10', impressions: 20100, clicks: 455, cost: 1402.1, conversions: 12,
  });
  const c = (await andrew('GET', '/marketing/campaigns')).body.find((x) => x.id === global.aquaId);
  assert.equal(c.months_reported, 2);
  assert.equal(c.last_month, '2026-10');
  assert.equal(Math.round(c.total_cost * 100), 268647);
  assert.equal(c.total_clicks, 867);
  assert.equal(c.total_conversions, 21.5);

  const results = (await andrew('GET', '/marketing/ad-results')).body;
  assert.deepEqual(results.map((x) => x.month), ['2026-10', '2026-09'], 'newest month first');
  assert.equal(results[0].campaign_name, 'Aquaculture — search');
  assert.equal(results[0].monthly_budget, 1500);
});

test('a campaign with results is ended, not deleted; an empty one a manager may delete', async () => {
  const blocked = await shane('DELETE', `/marketing/campaigns/${global.aquaId}`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /set it to Ended instead/);

  const empty = await andrew('POST', '/marketing/campaigns', { name: 'Test campaign', status: 'planned' });
  assert.equal((await andrew('DELETE', `/marketing/campaigns/${empty.body.id}`)).status, 403);
  assert.equal((await shane('DELETE', `/marketing/campaigns/${empty.body.id}`)).status, 200);
});

// ---- what Expenses approved for Google Ads --------------------------------------

test('ad spend is set against the Google Ads expenses approved and pending, month by month', async () => {
  const userId = get(`SELECT id FROM users WHERE username = 'andrew'`).id;
  const add = (n, date, vendor, category, amount, status) => run(
    `INSERT INTO expenses (expense_number, date, vendor, category, amount, purpose, site_code, status, submitted_by)
     VALUES (?, ?, ?, ?, ?, 'Test', 'CA-STK-01', ?, ?)`,
    `EXP-T-${n}`, date, vendor, category, amount, status, userId
  );
  add(1, '2031-10-01', 'Google Ads', 'Marketing', 1200, 'approved');
  add(2, '2031-10-15', 'google ads', 'Marketing', 300, 'pending'); // any case
  add(3, '2031-10-20', 'Google Ads', 'Marketing', 999, 'rejected'); // not approved
  add(4, '2031-10-05', 'Google Workspace', 'Other Operating', 50, 'approved'); // not Marketing
  add(5, '2031-10-07', 'Aquatic Trade Expo', 'Marketing', 2800, 'approved'); // not Google
  add(6, '2031-11-02', 'Google Ads', 'Marketing', 800, 'approved');

  const rows = (await andrew('GET', '/marketing/approved-ad-spend')).body.filter((r) => r.month >= '2031-01');
  assert.deepEqual(rows, [
    { month: '2031-11', approved: 800, pending: 0 },
    { month: '2031-10', approved: 1200, pending: 300 },
  ]);
});
