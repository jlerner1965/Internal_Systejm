// Google Analytics, pulled: the service-account sign-in and the reports, with
// Google stood in for by a fake fetch — so the test proves the JWT is one
// Google would accept, the report shapes land in the right tables, and a
// failed pull is a log line rather than an error.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const nodeCrypto = require('node:crypto');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-ga4-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
delete process.env.GA_SERVICE_ACCOUNT_JSON;
delete process.env.GA_SERVICE_ACCOUNT_FILE;

const { app } = require('../src/app');
const { get, all, run } = require('../src/db');
const ga4 = require('../src/ga4');

// A throwaway key pair standing in for the downloaded service-account file.
const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const ACCOUNT = {
  type: 'service_account', client_email: 'reports@aragocor-test.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
};
const ENV = { GA_SERVICE_ACCOUNT_JSON: JSON.stringify(ACCOUNT) };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const report = (dims, mets, rows) => ({
  dimensionHeaders: dims.map((name) => ({ name })), metricHeaders: mets.map((name) => ({ name })),
  rows: rows.map((r) => ({ dimensionValues: r.slice(0, dims.length).map((value) => ({ value })), metricValues: r.slice(dims.length).map((value) => ({ value: String(value) })) })),
});

// Google, as far as the sync can tell: checks the sign-in and answers the
// four reports by the dimensions asked for.
function fakeGoogle({ seen = [] } = {}) {
  return async (url, opts) => {
    seen.push(String(url));
    if (String(url).includes('oauth2.googleapis.com/token')) {
      const assertion = new URLSearchParams(opts.body).get('assertion');
      const [header, claims, sig] = assertion.split('.');
      const ok = nodeCrypto.verify('sha256', Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(sig, 'base64url'));
      const c = JSON.parse(Buffer.from(claims, 'base64url').toString());
      if (!ok || c.iss !== ACCOUNT.client_email || !c.scope.includes('analytics.readonly')) return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: 'tok-1', expires_in: 3600 });
    }
    assert.equal(opts.headers.Authorization, 'Bearer tok-1');
    assert.match(String(url), /properties\/424242:runReport$/);
    const body = JSON.parse(opts.body);
    const dims = body.dimensions.map((d) => d.name).join(',');
    if (dims === 'yearMonth') {
      return json(report(['yearMonth'], ['activeUsers', 'sessions', 'screenPageViews', 'engagementRate', 'keyEvents'], [
        ['202608', 1200, 1500, 4100, 0.5812, 14], ['202609', 1350, 1700, 4600, 0.6034, 19],
      ]));
    }
    if (dims === 'yearMonth,sessionDefaultChannelGroup') {
      return json(report(['yearMonth', 'sessionDefaultChannelGroup'], ['sessions'], [
        ['202609', 'Organic Search', 900], ['202609', 'Direct', 500], ['202609', 'Paid Search', 200], ['202609', 'Referral', 60], ['202609', 'Email', 40],
        ['202608', 'Organic Search', 1000], ['202608', 'Direct', 500],
      ]));
    }
    if (dims === 'date') {
      return json(report(['date'], ['activeUsers', 'sessions', 'screenPageViews', 'keyEvents'], [
        ['20260926', 40, 48, 120, 1], ['20260927', 52, 60, 150, 0], ['20260928', 45, 50, 130, 2],
      ]));
    }
    if (dims === 'yearMonth,pagePath') {
      const rows = [];
      for (let i = 0; i < 20; i++) rows.push(['202609', `/page-${i}`, 1000 - i * 10, i === 0 ? 5 : 0]);
      rows.push(['202608', '/', 900, 3]);
      return json(report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'], rows));
    }
    return json({ error: `unexpected report ${dims}` }, 400);
  };
}

let base, server, shane, andrew;
async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  return async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
}
test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  shane = await login('shane');
  andrew = await login('andrew');
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('the key is read from the environment or a file, and a bad one is nobody', () => {
  assert.equal(ga4.serviceAccount({}), null);
  assert.equal(ga4.serviceAccount({ GA_SERVICE_ACCOUNT_JSON: 'not json' }), null);
  assert.equal(ga4.serviceAccount({ GA_SERVICE_ACCOUNT_JSON: '{"client_email":"x"}' }), null, 'no private key');
  assert.equal(ga4.serviceAccount(ENV).client_email, ACCOUNT.client_email);
  const file = path.join(DATA_DIR, 'sa.json');
  fs.writeFileSync(file, JSON.stringify(ACCOUNT));
  assert.equal(ga4.serviceAccount({ GA_SERVICE_ACCOUNT_FILE: file }).client_email, ACCOUNT.client_email);
  assert.equal(ga4.serviceAccount({ GA_SERVICE_ACCOUNT_FILE: path.join(DATA_DIR, 'missing.json') }), null);
});

test('the sign-in is a JWT Google would accept, signed with the account key', async () => {
  const token = await ga4.accessToken(ACCOUNT, fakeGoogle(), 1_800_000_000);
  assert.equal(token, 'tok-1');
  const refused = fakeGoogle();
  await assert.rejects(
    () => ga4.accessToken({ ...ACCOUNT, client_email: 'someone-else@example.com' }, refused),
    /refused the sign-in \(400\)/
  );
});

test('the report bodies ask for the last year by month, 90 days by day, and last month’s pages', () => {
  const r = ga4.reportsFor('2026-09-28');
  assert.equal(r.months.dateRanges[0].startDate, '2025-09-01');
  assert.equal(r.daily.dateRanges[0].startDate, '90daysAgo');
  assert.equal(r.pages.dateRanges[0].startDate, '2026-08-01');
  assert.equal(ga4.monthsAgo('2026-01-15', 1), '2025-12-01');
  assert.equal(ga4.sourcesLine([{ sessionDefaultChannelGroup: 'Direct', sessions: 1 }, { sessionDefaultChannelGroup: 'Organic Search', sessions: 3 }]), 'Organic Search 75%, Direct 25%');
  assert.equal(ga4.sourcesLine([]), null);
});

test('unset, the status says so and a sync is a logged no-op', async () => {
  const status = (await andrew('GET', '/marketing/ga/status')).body;
  assert.equal(status.configured, false);
  assert.equal(status.account_email, null);
  assert.equal(status.mode, null, 'neither a key file nor the Google script');
  const r = await ga4.sync({ env: {} });
  assert.equal(r.ok, false);
  assert.match(r.message, /No Google key file/);
  assert.equal(get(`SELECT ok FROM sync_runs WHERE source = 'ga4' ORDER BY id DESC LIMIT 1`).ok, 0);
});

test('a manager sets the property id; staff may not; it has to look like one', async () => {
  assert.equal((await andrew('PUT', '/marketing/ga/settings', { property_id: '424242' })).status, 403);
  assert.equal((await shane('PUT', '/marketing/ga/settings', { property_id: 'G-ABC123' })).status, 400, 'a measurement id is not a property id');
  const r = await shane('PUT', '/marketing/ga/settings', { property_id: ' 424242 ' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.property_id, '424242');
  assert.equal(r.body.configured, false, 'still no key');
});

test('a pull fills the months, keeps a person’s notes, stores the days and the top pages', async () => {
  // A month typed in by hand, with a note — the note must survive Google's figures.
  const typed = await andrew('POST', '/marketing/web-reports', { month: '2026-08', users: 999, notes: 'Trade show month', report_url: 'https://analytics.google.com/x' });
  assert.equal(typed.status, 201, JSON.stringify(typed.body));

  const seen = [];
  const r = await ga4.sync({ env: ENV, fetchImpl: fakeGoogle({ seen }) });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.months, ['2026-08', '2026-09']);
  assert.equal(seen.filter((u) => u.includes(':runReport')).length, 4, 'four reports, one token');

  const aug = get(`SELECT * FROM web_reports WHERE month = '2026-08'`);
  assert.equal(aug.users, 1200, 'Google’s figure replaces the typed one');
  assert.equal(aug.notes, 'Trade show month');
  assert.equal(aug.report_url, 'https://analytics.google.com/x');
  assert.equal(aug.updated_by, null, 'not a person’s edit any more');
  const sep = get(`SELECT * FROM web_reports WHERE month = '2026-09'`);
  assert.equal(sep.engagement_rate, 60.3);
  assert.equal(sep.key_events, 19);
  assert.equal(sep.top_sources, 'Organic Search 53%, Direct 29%, Paid Search 12%, Referral 4%');

  assert.deepEqual(all(`SELECT date, users FROM web_daily ORDER BY date`).map((d) => `${d.date}:${d.users}`), ['2026-09-26:40', '2026-09-27:52', '2026-09-28:45']);
  const pages = all(`SELECT * FROM web_pages WHERE month = '2026-09' ORDER BY views DESC`);
  assert.equal(pages.length, 15, 'the top 15 of the month');
  assert.equal(pages[0].path, '/page-0');
  assert.equal(pages[0].key_events, 5);
  assert.equal(all(`SELECT * FROM web_pages WHERE month = '2026-08'`).length, 1);

  const status = ga4.status(ENV);
  assert.equal(status.configured, true);
  assert.equal(status.mode, 'key');
  assert.equal(status.last_run.ok, 1);
  assert.match(status.last_run.message, /2 months, 3 days, 21 page rows/);

  // The page's reads.
  const daily = (await andrew('GET', '/marketing/ga/daily')).body;
  assert.equal(daily.length, 3);
  const top = (await andrew('GET', '/marketing/ga/pages')).body;
  assert.equal(top[0].month, '2026-09', 'the latest month by default');
  assert.equal((await andrew('GET', '/marketing/ga/pages?month=2026-08')).body[0].path, '/');
});

test('a pull that Google refuses is a failed run in the log, not an error', async () => {
  const down = async (url) => (String(url).includes('oauth2') ? json({ access_token: 'tok-1' }) : new Response('quota exceeded', { status: 429 }));
  const r = await ga4.sync({ env: ENV, fetchImpl: down });
  assert.equal(r.ok, false);
  assert.match(r.message, /answered 429: quota exceeded/);
  const last = get(`SELECT * FROM sync_runs WHERE source = 'ga4' ORDER BY id DESC LIMIT 1`);
  assert.equal(last.ok, 0);
  assert.equal(get(`SELECT users FROM web_reports WHERE month = '2026-09'`).users, 1350, 'what was stored stays');
  // Staff cannot press Sync now; a manager can, and gets the failure back as a 502.
  assert.equal((await andrew('POST', '/marketing/ga/sync')).status, 403);
  run(`DELETE FROM settings WHERE key = 'ga_property_id'`);
  const r2 = await shane('POST', '/marketing/ga/sync');
  assert.equal(r2.status, 502);
  assert.match(r2.body.message, /No Google key file|No GA4 property/);
});

test('a manager uploads the key file from the page: checked, kept, used — and never shown back or backed up', async () => {
  const keyJson = JSON.stringify({ type: 'service_account', ...ACCOUNT });
  assert.equal((await andrew('PUT', '/marketing/ga/key', { key_json: keyJson })).status, 403, 'staff cannot');
  assert.equal((await shane('PUT', '/marketing/ga/key', { key_json: '{"hello":1}' })).status, 400, 'not a key file');
  assert.equal((await shane('PUT', '/marketing/ga/key', { key_json: JSON.stringify({ ...ACCOUNT, type: 'authorized_user' }) })).status, 400, 'a person’s login is not a service account');
  const damaged = JSON.stringify({ ...ACCOUNT, private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n' });
  assert.match((await shane('PUT', '/marketing/ga/key', { key_json: damaged })).body.error, /damaged/);

  const up = await shane('PUT', '/marketing/ga/key', { key_json: keyJson });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.account_email, ACCOUNT.client_email);
  assert.equal(up.body.key_source, 'app');
  assert.doesNotMatch(JSON.stringify(up.body), /PRIVATE KEY/);
  assert.doesNotMatch(JSON.stringify((await andrew('GET', '/marketing/ga/status')).body), /PRIVATE KEY/);

  // With the property id set again, a pull signs in with the uploaded key.
  await shane('PUT', '/marketing/ga/settings', { property_id: '424242' });
  const r = await ga4.sync({ env: {}, fetchImpl: fakeGoogle() });
  assert.equal(r.ok, true, r.message);
  // A key on the server wins over the uploaded one.
  const serverKey = JSON.stringify({ ...ACCOUNT, client_email: 'server@aragocor-test.iam.gserviceaccount.com' });
  assert.equal(ga4.status({ GA_SERVICE_ACCOUNT_JSON: serverKey }).key_source, 'server');
  assert.equal(ga4.status({ GA_SERVICE_ACCOUNT_JSON: serverKey }).account_email, 'server@aragocor-test.iam.gserviceaccount.com');

  // The whole-database download leaves the keys behind.
  const adminCookie = String((await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })).headers.get('set-cookie')).split(';')[0];
  const dl = await fetch(`${base}/api/backup`, { headers: { Cookie: adminCookie } });
  assert.equal(dl.status, 200);
  const copyPath = path.join(DATA_DIR, 'backup-check.db');
  fs.writeFileSync(copyPath, Buffer.from(await dl.arrayBuffer()));
  const { DatabaseSync } = require('node:sqlite');
  const copy = new DatabaseSync(copyPath);
  assert.equal(copy.prepare('SELECT COUNT(*) AS c FROM connection_keys').get().c, 0, 'no key in the backup');
  assert.ok(copy.prepare('SELECT COUNT(*) AS c FROM users').get().c > 0, 'the rest is there');
  copy.close();
  assert.equal(get('SELECT COUNT(*) AS c FROM connection_keys').c, 1, 'and the live key is untouched');

  const gone = await shane('DELETE', '/marketing/ga/key');
  assert.equal(gone.body.account_email, null);
  assert.equal(get('SELECT COUNT(*) AS c FROM connection_keys').c, 0);
});

