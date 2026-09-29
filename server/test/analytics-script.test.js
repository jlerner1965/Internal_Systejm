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
const keyDb = require('../src/db');

const PROPERTY = '424242';
const EMAIL = 'shane@aragocorminerals.com';
let server, base, serverDb;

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
      ['202608', augustUsers, 1500, 4100, '0.58123456', 14], ['202609', 1350, 1700, 4600, '0.60344827', 19],
    ]);
  }
  if (dims === 'yearMonth,sessionDefaultChannelGroup') {
    return report(['yearMonth', 'sessionDefaultChannelGroup'], ['sessions'], [
      ['202609', 'Organic Search', 900], ['202609', 'Direct', 500], ['202609', 'Paid Search', 200], ['202609', 'Referral', 60], ['202609', 'Email', 40],
      ['202608', 'Organic Search', 1000], ['202608', 'Direct', 500],
    ]);
  }
  if (dims === 'date') {
    return report(['date'], ['activeUsers', 'sessions', 'screenPageViews', 'keyEvents'], [
      ['20260926', 40, 48, 120, 1], ['20260927', 52, 60, 150, 0], ['20260928', 45, 50, 130, 2],
    ]);
  }
  if (dims === 'yearMonth,pagePath') {
    const rows = [];
    for (let i = 0; i < 20; i++) rows.push(['202609', `/page-${i}`, 1000 - i * 10, i === 0 ? 5 : 0]);
    rows.push(['202608', '/', 900, 3]);
    return report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'], rows);
  }
  throw new Error(`unexpected report ${dims}`);
}

// What a table holds for the months and days above — the same query on
// either database.
const TABLES = {
  web_reports: `SELECT month, users, sessions, views, engagement_rate, key_events, top_sources, updated_by FROM web_reports WHERE month IN ('2026-08', '2026-09') ORDER BY month`,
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

  // setUp: sends the figures once, then one daily run.
  vm.runInContext('setUp()', google);
  assert.equal(asked.length, 4, 'four reports');
  assert.ok(asked.every((a) => a.property === `properties/${PROPERTY}`));
  const request = JSON.parse(curl('GET', `${base}${pushPath}`, { headers: { 'X-GA-Key': key } }).text);
  assert.equal(request.property_id, PROPERTY);
  assert.deepEqual(asked.map((a) => a.body), ['months', 'sources', 'daily', 'pages'].map((n) => request.reports[n]), 'the system’s requests, as they are');
  assert.deepEqual(triggers.map((t) => [t.handler, t.everyDays, t.atHour]), [['sync', 1, 6]]);
  const log = google.logs.join('\n');
  assert.match(log, /Sent to the AragoCor system: 2 months, 3 days, 21 page rows, from the Google script/);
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
  assert.equal(byKeyFile.web_pages.length, 16, 'the top 15 of September, and August’s one');
  assert.deepEqual(stored(serverDb), byKeyFile);
  assert.equal(byKeyFile.web_reports[1].top_sources, 'Organic Search 53%, Direct 29%, Paid Search 12%, Referral 4%');
  assert.equal(byKeyFile.web_reports[1].engagement_rate, 60.3);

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
  assert.match(google.logs.join('\n'), /2 months, 0 days, 21 page rows, from the Google script · 1 problem: The daily report: Quota exceeded/);
  assert.equal(serverDb.prepare(`SELECT users FROM web_reports WHERE month = '2026-08'`).get().users, 1250, 'the months still went');
  assert.equal(serverDb.prepare('SELECT COUNT(*) AS c FROM web_daily').get().c, 3, 'the days already there stay');
  const failed = setupItem();
  assert.equal(failed.state, 'warn');
  assert.match(failed.detail, /^The last pull failed: .*The daily report: Quota exceeded/);
  delete failing.date;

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
  days.rows.push(
    { dimensionValues: [{ value: '20261345' }], metricValues: [{ value: '1' }, { value: '1' }, { value: '1' }, { value: '1' }] }, // not a date
    { dimensionValues: [{ value: '20260929' }], metricValues: [{ value: 'lots' }, { value: '1' }, { value: '1' }, { value: '1' }] }, // not a number
    { dimensionValues: [{ value: '20260930' }], metricValues: [{ value: '1' }] }, // cut short
    'nonsense',
  );
  const pages = report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'],
    Array.from({ length: 6000 }, (_, i) => ['202609', `/p-${i}`, 6000 - i, 0]));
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
  assert.deepEqual(serverDb.prepare('SELECT date FROM web_daily ORDER BY date').all().map((r) => r.date), ['2026-09-26', '2026-09-27', '2026-09-28'], 'only real days');
  assert.equal(serverDb.prepare(`SELECT COUNT(*) AS c FROM web_pages WHERE month = '2026-09'`).get().c, 15);
  const unsourced = JSON.parse(push({ reports: { sources: { dimensionHeaders: [{ name: 'yearMonth' }], metricHeaders: [{ name: 'sessions' }], rows: [] } } }).text);
  assert.match(unsourced.message, /The sources report: it has no sessionDefaultChannelGroup/);
  assert.equal(call('andrew', 'GET', '/marketing/ga/status').body.script_account, null, 'no account it could name');

  // A new key retires the old script; only a manager makes one.
  assert.equal(call('andrew', 'POST', '/marketing/ga/setup/rotate').status, 403);
  const rotated = call('shane', 'POST', '/marketing/ga/setup/rotate').body;
  assert.notEqual(rotated.key, key);
  assert.throws(() => vm.runInContext('sync()', google), /answered 401/);
  assert.equal(call('shane', 'GET', '/marketing/ga/setup').body.key, rotated.key);

  // The whole-database download leaves the script's key behind.
  const copyPath = path.join(DATA_DIR, 'backup-check.db');
  execFileSync('curl', ['-s', '-o', copyPath, '-H', `Cookie: ${as.admin}`, `${base}/api/backup`]);
  const copy = new DatabaseSync(copyPath);
  assert.equal(copy.prepare('SELECT COUNT(*) AS c FROM connection_keys').get().c, 0, 'no key in the backup');
  assert.ok(copy.prepare('SELECT COUNT(*) AS c FROM web_reports').get().c > 0, 'the figures are');
  copy.close();
});
