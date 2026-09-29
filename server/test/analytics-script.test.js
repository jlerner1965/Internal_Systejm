// The script Marketing → Website analytics hands over for Google Analytics
// with no key file (client/src/analyticsScript.js), run as Google Apps Script
// would run it — against stand-ins for Google's AnalyticsData service,
// UrlFetchApp, ScriptApp, Session and Logger — talking to a real server.
// UrlFetchApp blocks until the answer comes, so the server runs in a process
// of its own and the stand-in fetches with curl, as for the Google Ads script.
// The same answers from Google also go through the key-file pull, in this
// process with a database of its own, and the two must store the same.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const http = require('node:http');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const nodeCrypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-ga-script-'));
const KEY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-ga-keyfile-'));
delete process.env.GA_SERVICE_ACCOUNT_JSON;
delete process.env.GA_SERVICE_ACCOUNT_FILE;
// This process: the key-file pull, for comparison.
process.env.DATA_DIR = KEY_DIR;
process.env.DB_PATH = path.join(KEY_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
require('../src/app');
const ga4 = require('../src/ga4');
const { setSetting } = require('../src/notify');
const { today, addDays } = require('../src/validate');
const keyDb = require('../src/db');

const PROPERTY = '424242';
const EMAIL = 'shane@aragocorminerals.com';
let server, base, serverDb;

// The months and days as Google writes them, around today: what a pull asks for.
const TODAY = today();
const ymOf = (iso) => iso.slice(0, 7).replace('-', '');
const THIS = ymOf(TODAY);
const LAST = ymOf(ga4.monthsAgo(TODAY, 1));
const dayOf = (n) => addDays(TODAY, n).replace(/-/g, '');
const iso = (ym) => `${ym.slice(0, 4)}-${ym.slice(4)}`;
// Page addresses past 500 characters: kept whole, and past 1000, cut to it — by either way in.
const LONG = `/${'a'.repeat(700)}`;
const LONGER = `/${'b'.repeat(1200)}`;

const curl = (method, url, { headers = {}, body } = {}) => {
  const args = ['-s', '-i', '-X', method.toUpperCase(), url];
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  if (body !== undefined) args.push('--data-binary', '@-');
  // A large body is sent after an "HTTP/1.1 100 Continue" of its own.
  const out = execFileSync('curl', args, { input: body ?? '', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).replace(/^HTTP\/1\.1 100 Continue\r\n\r\n/, '');
  const split = out.indexOf('\r\n\r\n');
  return { status: Number(out.slice(9, 12)), head: out.slice(0, split), text: out.slice(split + 4) };
};

// Google's runReport answer, as the Data API gives it: metric values as
// strings, types on the metric headers, and the metadata around them.
const TYPES = { engagementRate: 'TYPE_FLOAT' };
const report = (dims, mets, rows) => ({
  dimensionHeaders: dims.map((name) => ({ name })),
  metricHeaders: mets.map((name) => ({ name, type: TYPES[name] || 'TYPE_INTEGER' })),
  rows: rows.map((r) => ({
    dimensionValues: r.slice(0, dims.length).map((value) => ({ value })),
    metricValues: r.slice(dims.length).map((value) => ({ value: String(value) })),
  })),
  rowCount: rows.length,
  metadata: { currencyCode: 'USD', timeZone: 'America/Los_Angeles' },
  kind: 'analyticsData#runReport',
});
let augustUsers = 1200;
function answer(body) {
  const dims = body.dimensions.map((d) => d.name).join(',');
  if (dims === 'yearMonth') {
    return report(['yearMonth'], ['activeUsers', 'sessions', 'screenPageViews', 'engagementRate', 'keyEvents'], [
      [LAST, augustUsers, 1500, 4100, '0.58123456', 14], [THIS, 1350, 1700, 4600, '0.60344827', 19],
    ]);
  }
  if (dims === 'yearMonth,sessionDefaultChannelGroup') {
    return report(['yearMonth', 'sessionDefaultChannelGroup'], ['sessions'], [
      [THIS, 'Organic Search', 900], [THIS, 'Direct', 500], [THIS, 'Paid Search', 200], [THIS, 'Referral', 60], [THIS, 'Email', 40],
      [LAST, 'Organic Search', 1000], [LAST, 'Direct', 500],
    ]);
  }
  if (dims === 'date') {
    return report(['date'], ['activeUsers', 'sessions', 'screenPageViews', 'keyEvents'], [
      [dayOf(-3), 40, 48, 120, 1], [dayOf(-2), 52, 60, 150, 0], [dayOf(-1), 45, 50, 130, 2],
    ]);
  }
  if (dims === 'yearMonth,pagePath') {
    const rows = [];
    for (let i = 0; i < 20; i++) rows.push([THIS, `/page-${i}`, 1000 - i * 10, i === 0 ? 5 : 0]);
    rows.push([LAST, '/', 900, 3], [LAST, LONG, 50, 0], [LAST, LONGER, 40, 1]);
    return report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'], rows);
  }
  throw new Error(`unexpected report ${dims}`);
}

// What a table holds for the months and days above — the same query on
// either database.
const TABLES = {
  web_reports: `SELECT month, users, sessions, views, engagement_rate, key_events, top_sources, updated_by FROM web_reports WHERE month IN ('${iso(LAST)}', '${iso(THIS)}') ORDER BY month`,
  web_daily: `SELECT date, users, sessions, views, key_events FROM web_daily ORDER BY date`,
  web_pages: `SELECT month, path, views, key_events FROM web_pages ORDER BY month, views DESC, path`,
};
const plainRows = (rows) => rows.map((r) => ({ ...r }));
const stored = (db) => Object.fromEntries(Object.entries(TABLES).map(([t, sql]) => [t, plainRows(db.prepare(sql).all())]));

test.before(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  const dbPath = path.join(DATA_DIR, 'aragocor.db');
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', `require('./src/app').app.listen(${port}, () => console.log('listening'))`], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, DB_PATH: dbPath, NOTIFY_NO_SWEEP: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => server.stdout.on('data', (d) => String(d).includes('listening') && resolve()));
  serverDb = new DatabaseSync(dbPath);
});
test.after(() => {
  serverDb?.close();
  server.kill();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(KEY_DIR, { recursive: true, force: true });
});

test('the Google Analytics script: no key file, the same figures as a key file, one daily run', async () => {
  const login = (u) => curl('POST', `${base}/api/auth/login`, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: `${u}123` }) })
    .head.match(/set-cookie: ([^;]+)/i)[1];
  const as = { shane: login('shane'), andrew: login('andrew'), admin: login('admin') };
  const call = (who, method, p, body) => {
    const r = curl(method, `${base}/api${p}`, { headers: { Cookie: as[who], 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: JSON.parse(r.text || 'null') };
  };
  const setupItem = () => call('andrew', 'GET', '/setup').body.items.find((i) => i.key === 'analytics');

  assert.equal(call('shane', 'PUT', '/marketing/ga/settings', { property_id: PROPERTY }).status, 200);
  assert.equal(setupItem().state, 'todo');
  assert.match(setupItem().detail, /a Google script connects it, no key file needed/);

  // The script's key: a manager's to see.
  assert.equal(call('andrew', 'GET', '/marketing/ga/setup').status, 403);
  const { key, path: pushPath } = call('shane', 'GET', '/marketing/ga/setup').body;
  assert.equal(pushPath, '/api/ga4/push');
  assert.ok(key && key.length >= 24);
  assert.doesNotMatch(JSON.stringify(call('andrew', 'GET', '/marketing/ga/status').body), new RegExp(key), 'the status never carries the key');
  const { analyticsScript } = await import(path.join(__dirname, '../../client/src/analyticsScript.js'));

  // ---- Google, stood in for ----
  const asked = [];
  const failing = {}; // report name → what Google says
  const triggers = [];
  const consent = { asked: [], partial: false }; // a box left unticked on Google's consent screen
  const google = {
    AnalyticsData: {
      Properties: {
        runReport: (body, property) => {
          asked.push({ body: JSON.parse(JSON.stringify(body)), property });
          const name = body.dimensions.map((d) => d.name).join(',');
          if (failing[name]) throw new Error(failing[name]);
          return answer(body);
        },
      },
    },
    UrlFetchApp: {
      fetch: (url, o) => {
        const r = curl(o.method, url, { headers: { ...o.headers, ...(o.contentType ? { 'Content-Type': o.contentType } : {}) }, body: o.payload });
        return { getResponseCode: () => r.status, getContentText: () => r.text };
      },
    },
    ScriptApp: {
      AuthMode: { FULL: 'FULL' },
      requireAllScopes: (mode) => {
        consent.asked.push(mode);
        if (consent.partial) throw new Error('Authorization is required to perform that action.');
      },
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => { triggers.splice(triggers.indexOf(t), 1); },
      newTrigger: (handler) => {
        const t = { handler, getHandlerFunction: () => handler };
        return {
          timeBased: () => ({
            everyDays: (n) => { t.everyDays = n; return { atHour: (h) => { t.atHour = h; return { create: () => { triggers.push(t); return t; } }; } }; },
          }),
        };
      },
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => EMAIL }) },
    Utilities: {},
    Logger: { log: (m) => google.logs.push(String(m)) },
    logs: [],
  };
  vm.createContext(google);
  vm.runInContext(analyticsScript({ url: `${base}${pushPath}`, key }), google);

  // A permission left unticked: Google asks again, before anything is sent or set to run.
  consent.partial = true;
  assert.throws(() => vm.runInContext('setUp()', google), /Authorization is required/);
  assert.deepEqual([asked.length, triggers.length, consent.asked], [0, 0, ['FULL']]);
  assert.equal(serverDb.prepare(`SELECT COUNT(*) AS c FROM sync_runs WHERE source = 'ga4'`).get().c, 0);
  consent.partial = false;

  // setUp: sends the figures once, then one daily run.
  vm.runInContext('setUp()', google);
  assert.equal(consent.asked.length, 2, 'every permission, first');
  assert.equal(asked.length, 4, 'four reports');
  assert.ok(asked.every((a) => a.property === `properties/${PROPERTY}`));
  const request = JSON.parse(curl('GET', `${base}${pushPath}`, { headers: { 'X-GA-Key': key } }).text);
  assert.equal(request.property_id, PROPERTY);
  assert.deepEqual(asked.map((a) => a.body), ['months', 'sources', 'daily', 'pages'].map((n) => request.reports[n]), 'the system’s requests, as they are');
  assert.deepEqual(triggers.map((t) => [t.handler, t.everyDays, t.atHour]), [['sync', 1, 6]]);
  const log = google.logs.join('\n');
  assert.match(log, /Sent to the AragoCor system: 2 months, 3 days, 23 page rows, from the Google script/);
  assert.match(log, /Set: sync runs by itself every morning between 6 and 7\./);
  assert.match(log, /Nothing else to do/);

  // Stored exactly as the key-file pull stores the same answers from Google.
  const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const account = { type: 'service_account', client_email: 'reports@aragocor-test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const keyFileGoogle = async (url, opts) => {
    if (String(url).includes('oauth2.googleapis.com/token')) {
      const [header, claims, sig] = new URLSearchParams(opts.body).get('assertion').split('.');
      assert.ok(nodeCrypto.verify('sha256', Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(sig, 'base64url')));
      return json({ access_token: 'tok-1' });
    }
    assert.match(String(url), new RegExp(`properties/${PROPERTY}:runReport$`));
    return json(answer(JSON.parse(opts.body)));
  };
  setSetting('ga_property_id', PROPERTY, null);
  const pulled = await ga4.sync({ env: { GA_SERVICE_ACCOUNT_JSON: JSON.stringify(account) }, fetchImpl: keyFileGoogle });
  assert.equal(pulled.ok, true, pulled.message);
  const byKeyFile = stored(keyDb.db);
  assert.equal(byKeyFile.web_reports.length, 2);
  assert.equal(byKeyFile.web_daily.length, 3);
  assert.equal(byKeyFile.web_pages.length, 18, 'the top 15 of this month, and last month’s three');
  assert.deepEqual(stored(serverDb), byKeyFile);
  assert.deepEqual(byKeyFile.web_pages.filter((p) => p.month === iso(LAST)).map((p) => p.path.length), [1, 701, 1000], 'long addresses kept, the longest cut to 1000');
  assert.equal(byKeyFile.web_reports[1].top_sources, 'Organic Search 53%, Direct 29%, Paid Search 12%, Referral 4%');
  assert.equal(byKeyFile.web_reports[1].engagement_rate, 60.3);

  // The morning's key-file pull waits while the script is sending, so the two
  // never take turns on the page; with no key file it does nothing at all. A
  // script that sends only problems — run as a Google account that cannot see
  // the property, say — does not hold a working key file back.
  const keyEnv = { GA_SERVICE_ACCOUNT_JSON: JSON.stringify(account) };
  const runs = () => keyDb.get(`SELECT COUNT(*) AS c FROM sync_runs WHERE source = 'ga4'`).c;
  const sentAgo = (hours) => { // as if the script's latest push came that long ago
    keyDb.run(`UPDATE sync_runs SET ran_at = datetime('now', ?) WHERE id = (SELECT MAX(id) FROM sync_runs WHERE source = 'ga4')`, `-${hours} hours`);
    keyDb.run(`UPDATE settings SET updated_at = datetime('now', ?) WHERE key = 'ga_script_account'`, `-${hours} hours`);
  };
  const answers = Object.fromEntries(Object.entries(ga4.reportsFor(TODAY)).map(([n, body]) => [n, answer(body)]));
  assert.equal(await ga4.morningPull({ env: {} }), null, 'no key file');
  assert.equal(ga4.receive({ reports: answers, account: EMAIL }).ok, true);
  sentAgo(8);
  const ran = runs();
  assert.equal(await ga4.morningPull({ env: keyEnv, fetchImpl: keyFileGoogle }), null, 'the script sent this morning');
  assert.equal(runs(), ran);
  assert.equal(ga4.status(keyEnv).mode, 'script');
  const denied = 'The months report: User does not have sufficient permissions for this property.';
  assert.equal(ga4.receive({ reports: {}, account: EMAIL, errors: [denied] }).ok, false);
  sentAgo(8);
  assert.equal((await ga4.morningPull({ env: keyEnv, fetchImpl: keyFileGoogle })).ok, true, 'the script sent only problems: the key file reads');
  assert.equal(runs(), ran + 2);
  assert.equal(ga4.status(keyEnv).mode, 'key');
  assert.equal(ga4.receive({ reports: answers, account: EMAIL }).ok, true);
  sentAgo(40);
  assert.equal((await ga4.morningPull({ env: keyEnv, fetchImpl: keyFileGoogle })).ok, true, 'quiet for over a day: the key file reads');
  assert.equal(runs(), ran + 4);
  assert.equal(ga4.status(keyEnv).mode, 'key');

  // How it is connected, on the page and on Setup.
  const status = call('andrew', 'GET', '/marketing/ga/status').body;
  assert.equal(status.mode, 'script');
  assert.equal(status.script_account, EMAIL);
  assert.equal(status.configured, true);
  assert.equal(status.account_email, null, 'no key file');
  assert.equal(status.last_run.ok, 1);
  assert.match(status.last_run.message, /from the Google script$/);
  const done = setupItem();
  assert.equal(done.state, 'done');
  assert.equal(done.detail, `Reading through the Google script, as ${EMAIL}`);
  assert.ok(done.at);

  // "Sync now" with no key file does not pass for a failed pull.
  const now = call('shane', 'POST', '/marketing/ga/sync');
  assert.equal(now.status, 502);
  assert.match(now.body.message, /comes in through the Google script, which runs by itself/);
  assert.doesNotMatch(now.body.message, /No Google key file/);
  assert.match(now.body.message, /script\.google\.com and run setUp$/, 'setUp, which also sets the daily run');
  assert.equal(now.body.status.last_run.id, status.last_run.id, 'nothing recorded');

  // setUp again: still one daily run.
  google.logs.length = 0;
  vm.runInContext('setUp()', google);
  assert.equal(triggers.length, 1);
  assert.match(google.logs.join('\n'), /in place of the daily run set before/);

  // One report Google refuses: reported, and the others still stored.
  augustUsers = 1250;
  failing.date = 'Quota exceeded for property 424242';
  google.logs.length = 0;
  vm.runInContext('sync()', google);
  assert.match(google.logs.join('\n'), /Problem: The daily report: Quota exceeded for property 424242/);
  assert.match(google.logs.join('\n'), /2 months, 0 days, 23 page rows, from the Google script · 1 problem: The daily report: Quota exceeded/);
  assert.equal(serverDb.prepare(`SELECT users FROM web_reports WHERE month = ?`).get(iso(LAST)).users, 1250, 'the months still went');
  assert.equal(serverDb.prepare('SELECT COUNT(*) AS c FROM web_daily').get().c, 3, 'the days already there stay');
  const failed = setupItem();
  assert.equal(failed.state, 'warn');
  assert.match(failed.detail, /^The last pull failed: .*The daily report: Quota exceeded/);
  delete failing.date;

  // Every report refused — the Google account chosen cannot see the property:
  // setUp still sets the daily run, but does not say there is nothing else to do.
  const denied4 = 'User does not have sufficient permissions for this property.';
  for (const n of ['yearMonth', 'yearMonth,sessionDefaultChannelGroup', 'date', 'yearMonth,pagePath']) failing[n] = denied4;
  google.logs.length = 0;
  vm.runInContext('setUp()', google);
  const deniedLog = google.logs.join('\n');
  assert.match(deniedLog, /0 months, 0 days, 0 page rows, from the Google script · 4 problems: The months report: User does not have sufficient permissions/);
  assert.doesNotMatch(deniedLog, /Nothing else to do/);
  assert.equal(google.logs.at(-1), 'Not everything came through - fix the problems above, then run setUp again. Most often it is the Google account: it has to be one that can see the GA4 property in Google Analytics.');
  assert.equal(triggers.length, 1);
  for (const n of Object.keys(failing)) delete failing[n];

  // The Google Analytics Data API service not added: said plainly, in the log
  // and to the system.
  const bare = vm.createContext({ ...google, AnalyticsData: undefined, logs: [] });
  delete bare.AnalyticsData;
  bare.Logger = { log: (m) => bare.logs.push(String(m)) };
  vm.runInContext(analyticsScript({ url: `${base}${pushPath}`, key }), bare);
  const before = triggers.length;
  assert.throws(() => vm.runInContext('setUp()', bare), /not added to this project/);
  assert.equal(bare.logs[0], 'The Google Analytics Data API is not added to this project. On the left: Services -> + -> Google Analytics Data API -> Add. Then run setUp again.');
  assert.equal(triggers.length, before, 'no daily run until it works');
  assert.match(setupItem().detail, /The last pull failed: .*Google Analytics Data API is not added/);

  // Run by hand, as the page says: setUp, never sync alone — a setUp that
  // stopped here set no daily run, and only setUp sets one.
  const page = fs.readFileSync(path.join(__dirname, '../../client/src/pages/Website.jsx'), 'utf8');
  assert.doesNotMatch(page, /→ sync → Run/);
  assert.equal(page.match(/the project → setUp → Run/g).length, 2);

  // It works again the next morning.
  vm.runInContext('sync()', google);
  assert.equal(setupItem().state, 'done');

  // A wrong key stops it with the system's answer in Google's log.
  const wrong = vm.createContext({ ...google });
  vm.runInContext(analyticsScript({ url: `${base}${pushPath}`, key: 'not-the-key' }), wrong);
  assert.throws(() => vm.runInContext('sync()', wrong), /answered 401: .*Bad or missing Google Analytics script key/);

  // Straight at the way in: the key, then the body, checked.
  const push = (body, headers = {}) => curl('POST', `${base}${pushPath}`, { headers: { 'Content-Type': 'application/json', 'X-GA-Key': key, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  assert.equal(curl('GET', `${base}${pushPath}`).status, 401);
  assert.equal(curl('GET', `${base}${pushPath}?key=${encodeURIComponent(key)}`).status, 401, 'the key goes in the header, never the address');
  assert.equal(push({}, { 'X-GA-Key': 'not-the-key' }).status, 401);
  assert.equal(push({ reports: {} }, { 'Sec-Fetch-Site': 'cross-site' }).status, 200, 'from Google’s servers, like the Ads script');
  assert.equal(push('{"reports":').status, 400);
  assert.equal(push(JSON.stringify({ reports: {}, padding: 'x'.repeat(4_100_000) })).status, 413);

  const days = answer({ dimensions: [{ name: 'date' }] });
  const ones = [{ value: '1' }, { value: '1' }, { value: '1' }, { value: '1' }];
  days.rows.push(
    { dimensionValues: [{ value: '20261345' }], metricValues: ones }, // not a date
    { dimensionValues: [{ value: TODAY.replace(/-/g, '') }], metricValues: [{ value: 'lots' }, { value: '1' }, { value: '1' }, { value: '1' }] }, // not a number
    { dimensionValues: [{ value: TODAY.replace(/-/g, '') }], metricValues: [{ value: '1' }] }, // cut short
    'nonsense',
  );
  const pages = report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'],
    Array.from({ length: 6000 }, (_, i) => [THIS, `/p-${i}`, 6000 - i, 0]));
  const odd = JSON.parse(push({
    reports: {
      months: { rows: 'all of them' },
      sources: { dimensionHeaders: [{ name: 'yearMonth' }], metricHeaders: [{ name: 'sessions' }], rows: [] },
      daily: days, pages, evil: { dimensionHeaders: [], metricHeaders: [], rows: [] },
    },
    account: 'not an email',
  }).text);
  assert.equal(odd.ok, false);
  assert.match(odd.message, /^0 months, 3 days, 5000 page rows, from the Google script · 2 problems: The months report: not a Google Analytics report/);
  const last = serverDb.prepare(`SELECT message FROM sync_runs WHERE source = 'ga4' ORDER BY id DESC LIMIT 1`).get();
  assert.equal(last.message, odd.message);
  assert.match(last.message, /2 problems/);
  assert.deepEqual(serverDb.prepare('SELECT date FROM web_daily ORDER BY date').all().map((r) => r.date), [-3, -2, -1].map((n) => addDays(TODAY, n)), 'only real days');
  assert.equal(serverDb.prepare(`SELECT COUNT(*) AS c FROM web_pages WHERE month = ?`).get(iso(THIS)).c, 15);
  const unsourced = JSON.parse(push({ reports: { sources: { dimensionHeaders: [{ name: 'yearMonth' }], metricHeaders: [{ name: 'sessions' }], rows: [] } } }).text);
  assert.match(unsourced.message, /The sources report: it has no sessionDefaultChannelGroup/);
  assert.equal(call('andrew', 'GET', '/marketing/ga/status').body.script_account, null, 'no account it could name');

  // A dimension where a metric goes or the other way round, a header that is
  // not one, more than was asked for: named, nothing stored, never a crash.
  const MONTH_METRICS = ['activeUsers', 'sessions', 'screenPageViews', 'engagementRate', 'keyEvents'];
  const DAY_METRICS = ['activeUsers', 'sessions', 'screenPageViews', 'keyEvents'];
  const lastRun = () => serverDb.prepare(`SELECT ok, message FROM sync_runs WHERE source = 'ga4' ORDER BY id DESC LIMIT 1`).get();
  const refused = (reports) => {
    const r = push({ reports });
    assert.equal(r.status, 200, r.text);
    const out = JSON.parse(r.text);
    assert.equal(out.ok, false);
    assert.deepEqual({ ...lastRun() }, { ok: 0, message: out.message }, 'recorded');
    return out.message;
  };
  const figures = stored(serverDb);
  assert.match(refused({ months: report([], ['yearMonth', ...MONTH_METRICS], [[THIS, THIS, 1, 1, 1, '0.5', 1]]) }), /The months report: it has no yearMonth$/);
  assert.match(refused({ daily: report(['date'], ['date', ...DAY_METRICS], [[dayOf(-1), dayOf(-1), 1, 1, 1, 1]]) }), /The daily report: it has more than was asked for$/);
  assert.match(refused({ months: report(['yearMonth', 'activeUsers'], MONTH_METRICS.slice(1), [[THIS, 'lots', 1, 1, '0.5', 1]]) }), /The months report: it has no activeUsers$/);
  assert.match(refused({ months: report(['yearMonth', 'yearMonth'], MONTH_METRICS, [[THIS, THIS, 1, 1, 1, '0.5', 1]]) }), /The months report: it has more than was asked for$/);
  assert.match(refused({ daily: { dimensionHeaders: [null, { name: 'date' }], metricHeaders: DAY_METRICS.map((name) => ({ name })), rows: [] } }), /The daily report: not a Google Analytics report$/);
  assert.match(refused({ daily: { dimensionHeaders: [{ name: 7 }], metricHeaders: DAY_METRICS.map((name) => ({ name })), rows: [] } }), /The daily report: not a Google Analytics report$/);
  assert.deepEqual(stored(serverDb), figures, 'nothing stored');

  // Only the dates a pull asks for — nothing older, nothing ahead, nothing
  // that is not on the calendar — so a month typed in by hand stays as it is.
  const real = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6))).getUTCDate() === +d.slice(6);
  const touched = [...new Set(Array.from({ length: 93 }, (_, i) => dayOf(i - 91).slice(0, 6)))];
  const notADay = touched.flatMap((m) => [`${m}30`, `${m}31`]).find((d) => d >= dayOf(-91) && d <= dayOf(1) && !real(d));
  assert.ok(notADay, 'there is always a 30th or 31st that is not a day in three months');
  const far = JSON.parse(push({
    reports: {
      months: report(['yearMonth'], MONTH_METRICS, ['199001', '999912', ymOf(ga4.monthsAgo(TODAY, 13)), ymOf(ga4.monthsAgo(TODAY, -2))].map((m) => [m, 7, 7, 7, '0.5', 7])),
      daily: report(['date'], DAY_METRICS, [dayOf(-120), dayOf(3), notADay].map((d) => [d, 7, 7, 7, 7])),
      pages: report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'], [[ymOf(ga4.monthsAgo(TODAY, 2)), '/old', 7, 0]]),
    },
  }).text);
  assert.equal(far.message, '0 months, 0 days, 0 page rows, from the Google script');
  assert.deepEqual(stored(serverDb), figures);
  assert.equal(serverDb.prepare('SELECT COUNT(*) AS c FROM web_reports').get().c, 2, 'no other month');
  assert.equal(serverDb.prepare('SELECT COUNT(*) AS c FROM web_pages WHERE month < ?').get(iso(LAST)).c, 0);

  // The same page twice in a month: stored once, the first — Google lists the most viewed first.
  const PAGE_METRICS = ['screenPageViews', 'keyEvents'];
  const twice = JSON.parse(push({ reports: { pages: report(['yearMonth', 'pagePath'], PAGE_METRICS, [[THIS, '/a', 2, 0], [THIS, '/a', 1, 0]]) } }).text);
  assert.deepEqual(twice, { ok: true, message: '0 months, 0 days, 1 page rows, from the Google script' });
  assert.deepEqual(serverDb.prepare('SELECT path, views FROM web_pages WHERE month = ?').all(iso(THIS)).map((r) => ({ ...r })), [{ path: '/a', views: 2 }]);

  // The same month, day or source over and over, the month's sources line
  // long: each read once, the first — so a push cannot multiply what is stored.
  const channel = (n) => `${'C'.repeat(990)}${n}`;
  const repeated = JSON.parse(push({
    reports: {
      months: report(['yearMonth'], MONTH_METRICS, Array.from({ length: 5000 }, (_, i) => [THIS, 70 + i, 7, 7, '0.5', 7])),
      sources: report(['yearMonth', 'sessionDefaultChannelGroup'], ['sessions'], [[THIS, channel(1), 30], [THIS, channel(1), 99], [THIS, channel(2), 10]]),
      daily: report(['date'], DAY_METRICS, Array.from({ length: 5000 }, (_, i) => [dayOf(-1), 50 + i, 7, 7, 7])),
    },
  }).text);
  assert.deepEqual(repeated, { ok: true, message: '1 months, 1 days, 0 page rows, from the Google script' });
  const once = serverDb.prepare('SELECT users, top_sources FROM web_reports WHERE month = ?').get(iso(THIS));
  assert.deepEqual({ ...once }, { users: 70, top_sources: `${channel(1)} 75%, ${channel(2)} 25%` });
  assert.equal(serverDb.prepare('SELECT users FROM web_daily WHERE date = ?').get(addDays(TODAY, -1)).users, 50);

  // Storing fails: the month's pages are not left half replaced, and the run says why.
  serverDb.exec(`CREATE TRIGGER pages_full BEFORE INSERT ON web_pages BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);
  const full = JSON.parse(push({ reports: { pages: report(['yearMonth', 'pagePath'], PAGE_METRICS, [[THIS, '/b', 5, 0]]) }, account: EMAIL }).text);
  serverDb.exec('DROP TRIGGER pages_full');
  assert.equal(full.ok, false);
  assert.match(full.message, /^0 months, 0 days, 1 page rows, from the Google script · 1 problem: The figures could not be stored: .*the disk is full$/);
  assert.deepEqual({ ...lastRun() }, { ok: 0, message: full.message });
  assert.deepEqual(serverDb.prepare('SELECT path FROM web_pages WHERE month = ?').all(iso(THIS)).map((r) => r.path), ['/a']);

  // A body sent in pieces, with no length given, is held to the same limit —
  // and without the key nothing of it is read.
  const inPieces = (size, headers) => new Promise((resolve) => {
    const req = http.request(`${base}${pushPath}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } });
    req.on('response', (res) => { resolve(res.statusCode); res.resume(); req.destroy(); });
    req.on('error', (err) => resolve(`error: ${err.message}`));
    const piece = Buffer.alloc(1 << 20, 'x');
    let sent = 0;
    const more = () => {
      while (sent < size) {
        sent += piece.length;
        if (!req.write(piece)) return req.once('drain', more);
      }
      return req.end('"}');
    };
    req.write('{"padding":"');
    more();
  });
  assert.equal(await inPieces(10_000_000, { 'X-GA-Key': key }), 413);
  assert.equal(await inPieces(10_000_000, {}), 401);
  assert.equal(push('{"reports":', { 'X-GA-Key': 'not-the-key' }).status, 401, 'the key before the body');

  // Nothing from the script here at all — as after restoring a backup, which
  // keeps the account it sent as but not its runs or its key: a look, not done.
  serverDb.exec(`DELETE FROM sync_runs WHERE source = 'ga4'`);
  const unheard = setupItem();
  assert.deepEqual([unheard.state, unheard.detail], ['warn', 'The Google script has not sent anything yet — copy it again, paste it over the old one at script.google.com and run setUp']);
  assert.deepEqual([call('andrew', 'GET', '/marketing/ga/status').body.mode, call('andrew', 'GET', '/marketing/ga/status').body.last_run], ['script', null]);

  // A new key retires the old script; only a manager makes one.
  assert.equal(call('andrew', 'POST', '/marketing/ga/setup/rotate').status, 403);
  const rotated = call('shane', 'POST', '/marketing/ga/setup/rotate').body;
  assert.notEqual(rotated.key, key);
  assert.throws(() => vm.runInContext('sync()', google), /answered 401/);
  assert.equal(call('shane', 'GET', '/marketing/ga/setup').body.key, rotated.key);
  // Pasted again with the new key, it sends as before.
  vm.runInContext(analyticsScript({ url: `${base}${pushPath}`, key: rotated.key }), google);
  vm.runInContext('sync()', google);
  assert.equal(setupItem().state, 'done');

  // Stop using the script, a manager's to do: its key stops working and it no
  // longer counts as connected, so a key file can be uploaded instead.
  assert.equal(call('andrew', 'DELETE', '/marketing/ga/setup').status, 403);
  const stopped = call('shane', 'DELETE', '/marketing/ga/setup');
  assert.equal(stopped.status, 200);
  assert.deepEqual([stopped.body.mode, stopped.body.script_account], [null, null]);
  assert.equal(curl('GET', `${base}${pushPath}`, { headers: { 'X-GA-Key': rotated.key } }).status, 401);
  assert.deepEqual([setupItem().state, setupItem().detail], ['todo', 'Not connected yet — a Google script connects it, no key file needed']);
  assert.notEqual(call('shane', 'GET', '/marketing/ga/setup').body.key, rotated.key, 'a new key to set it up again');

  // Then a key file: not done until the key itself has pulled — the script's
  // last good run says nothing of whether the key works.
  const keyed = call('shane', 'PUT', '/marketing/ga/key', { key_json: JSON.stringify(account) });
  assert.equal(keyed.status, 200);
  assert.deepEqual([keyed.body.mode, keyed.body.last_run], ['key', null]);
  assert.deepEqual([setupItem().state, setupItem().detail], ['todo', 'The key is set — press Sync now to check it works']);

  // The whole-database download leaves the script's key behind.
  const copyPath = path.join(DATA_DIR, 'backup-check.db');
  execFileSync('curl', ['-s', '-o', copyPath, '-H', `Cookie: ${as.admin}`, `${base}/api/backup`]);
  const copy = new DatabaseSync(copyPath);
  assert.equal(copy.prepare('SELECT COUNT(*) AS c FROM connection_keys').get().c, 0, 'no key in the backup');
  assert.ok(copy.prepare('SELECT COUNT(*) AS c FROM web_reports').get().c > 0, 'the figures are');
  copy.close();
});
