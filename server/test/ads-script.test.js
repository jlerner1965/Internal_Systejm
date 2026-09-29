// The script Marketing → Google Ads hands over (client/src/adsScript.js),
// run as Google Ads would run it — against stand-ins for Google's AdsApp,
// UrlFetchApp and Utilities — talking to a real server. Google's UrlFetchApp
// blocks until the answer comes, so the server runs in a process of its own
// and the stand-in fetches with curl.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-ads-script-'));
const ZONE = 'America/Los_Angeles';
const CLICK = 'Cj0KCQjw_script_click_0001';
let server, base;

const curl = (method, url, { headers = {}, body } = {}) => {
  const args = ['-s', '-i', '-X', method.toUpperCase(), url];
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  if (body !== undefined) args.push('--data-binary', '@-');
  const out = execFileSync('curl', args, { input: body ?? '', encoding: 'utf8' });
  const split = out.indexOf('\r\n\r\n');
  return { status: Number(out.slice(9, 12)), head: out.slice(0, split), text: out.slice(split + 4) };
};
const dayIn = (d, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

test.before(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', `require('./src/app').app.listen(${port}, () => console.log('listening'))`], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, DB_PATH: path.join(DATA_DIR, 'aragocor.db'), NOTIFY_NO_SWEEP: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => server.stdout.on('data', (d) => String(d).includes('listening') && resolve()));
});
test.after(() => {
  server.kill();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('the Google Ads script: uploads won business once, finds the click’s campaign, sends the days and terms', async () => {
  const login = (u) => curl('POST', `${base}/api/auth/login`, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: `${u}123` }) })
    .head.match(/set-cookie: ([^;]+)/i)[1];
  const shane = login('shane');
  const call = (method, p, body) => {
    const r = curl(method, `${base}/api${p}`, { headers: { Cookie: shane, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return JSON.parse(r.text || 'null');
  };

  // A lead from an ad click two days ago; a sample asked for makes it qualified.
  const clickAt = new Date(Date.now() - 2 * 864e5);
  const inboundKey = call('GET', '/notify/inbound').key;
  const lead = JSON.parse(curl('POST', `${base}/api/inbound/lead`, {
    headers: { 'Content-Type': 'application/json', 'X-Inbound-Key': inboundKey },
    body: JSON.stringify({ company: 'Script Test Aquafarm', email: 'kim@aquafarm.example', message: 'Two tonnes', gclid: CLICK, click_at: clickAt.toISOString() }),
  }).text);
  const bulk = call('GET', '/minerals').find((m) => m.code === 'ARG-B');
  call('POST', '/samples', { customer_id: lead.id, mineral_id: bulk.id, quantity_lb: 50, purpose: 'Trial' });

  const { key, path: syncPath } = call('GET', '/ads/setup');
  const { adsScript } = await import(path.join(__dirname, '../../client/src/adsScript.js'));

  // ---- Google, stood in for ----
  const clickDay = dayIn(clickAt, ZONE);
  const uploads = [];
  const queries = [];
  const iter = (rows) => { let i = 0; return { hasNext: () => i < rows.length, next: () => rows[i++] }; };
  let preview = false;
  // The account as the script finds it, and what it asks Google to change.
  const state = {
    autoTagging: true,
    actions: [
      { name: 'AragoCor - Qualified lead', type: 'UPLOAD_CLICKS', status: 'ENABLED' },
      { name: 'AragoCor - Sample shipped', type: 'UPLOAD_CLICKS', status: 'ENABLED' },
      { name: 'AragoCor - Quote accepted', type: 'UPLOAD_CLICKS', status: 'ENABLED' },
      // Named right, but a website tag — not an import the uploads can go to.
      { name: 'AragoCor - Customer paid', type: 'WEBPAGE', status: 'ENABLED' },
      { name: 'Contact form (GA4)', type: 'GOOGLE_ANALYTICS_4_CUSTOM', status: 'ENABLED' },
    ],
    refuse: [], // categories Google turns down, or a name it refuses outright
  };
  const mutations = [];
  const result = (ok, message, name = null) => ({ isSuccessful: () => ok, getErrorMessages: () => (ok ? [] : [message]), getResourceName: () => name });
  const google = {
    AdsApp: {
      currentAccount: () => ({ getCustomerId: () => '123-456-7890', getName: () => 'AragoCor Minerals', getCurrencyCode: () => 'USD', getTimeZone: () => ZONE }),
      getExecutionInfo: () => ({ isPreview: () => preview }),
      bulkUploads: () => ({
        newCsvUpload: (columns, opts) => {
          const u = { columns: [...columns], opts: { ...opts }, rows: [], forConversions: false, applied: false };
          uploads.push(u);
          return {
            forOfflineConversions: () => { u.forConversions = true; },
            setFileName: (n) => { u.name = n; },
            append: (row) => { for (const k of Object.keys(row)) assert.ok(u.columns.includes(k), `unknown column ${k}`); u.rows.push({ ...row }); },
            apply: () => { u.applied = true; },
          };
        },
      }),
      // Google hands int64 fields back as strings.
      search: (q) => {
        queries.push(q);
        if (/FROM campaign /.test(q)) {
          return iter([
            { segments: { date: clickDay }, campaign: { id: '555', name: 'Aquaculture — search' }, metrics: { impressions: '900', clicks: '40', costMicros: '180500000', conversions: 2, conversionsValue: 0 } },
            { segments: { date: clickDay }, campaign: { id: '777', name: 'Glass — search' }, metrics: { impressions: '400', clicks: '12', costMicros: '130000000', conversions: 0, conversionsValue: 0 } },
          ]);
        }
        if (/FROM search_term_view/.test(q)) {
          return iter([
            { searchTermView: { searchTerm: 'aragonite for fish farms' }, campaign: { name: 'Aquaculture — search' }, metrics: { impressions: '100', clicks: '9', costMicros: '45000000', conversions: 1 } },
            { searchTermView: { searchTerm: 'aragonite for fish farms' }, campaign: { name: 'Aquaculture — search' }, metrics: { impressions: '50', clicks: '3', costMicros: '15000000', conversions: 0 } },
            { searchTermView: { searchTerm: 'free sand' }, campaign: { name: 'Aquaculture — search' }, metrics: { impressions: '300', clicks: '20', costMicros: '70000000', conversions: 0 } },
          ]);
        }
        if (/FROM customer$/.test(q.trim())) return iter([{ customer: { autoTaggingEnabled: state.autoTagging } }]);
        if (/FROM conversion_action/.test(q)) return iter(state.actions.map((a) => ({ conversionAction: { ...a } })));
        if (/FROM click_view/.test(q)) {
          const day = q.match(/segments\.date = '(\d{4}-\d{2}-\d{2})'/)[1];
          return iter(day !== clickDay ? [] : [
            { clickView: { gclid: 'Cj0KCQjw_someone_else', keywordInfo: { text: 'sand', matchType: 'BROAD' } }, segments: { date: day }, campaign: { id: '777', name: 'Glass — search' }, adGroup: { name: 'Other' } },
            { clickView: { gclid: CLICK, keywordInfo: { text: 'aragonite for fish farms', matchType: 'PHRASE' } }, segments: { date: day }, campaign: { id: '555', name: 'Aquaculture — search' }, adGroup: { name: 'Fish farms' } },
          ]);
        }
        throw new Error(`unexpected query: ${q}`);
      },
      mutate: (op) => {
        mutations.push(JSON.parse(JSON.stringify(op)));
        if (op.conversionActionOperation) {
          const a = op.conversionActionOperation.create;
          if (state.refuse.includes(a.category) || state.refuse.includes(a.name)) return result(false, `Google refused ${a.category}`);
          if (state.actions.some((x) => x.name === a.name)) return result(false, 'DUPLICATE_NAME');
          state.actions.push({ name: a.name, type: a.type, status: a.status });
          return result(true, null, `customers/1234567890/conversionActions/${state.actions.length}`);
        }
        if (op.customerOperation) {
          state.autoTagging = op.customerOperation.update.autoTaggingEnabled;
          return result(true, null, op.customerOperation.update.resourceName);
        }
        throw new Error(`unexpected mutate: ${JSON.stringify(op)}`);
      },
    },
    UrlFetchApp: {
      fetch: (url, o) => {
        const r = curl(o.method, url, { headers: { ...o.headers, ...(o.contentType ? { 'Content-Type': o.contentType } : {}) }, body: o.payload });
        return { getResponseCode: () => r.status, getContentText: () => r.text };
      },
    },
    Utilities: { formatDate: (d, zone, format) => { assert.equal(format, 'yyyy-MM-dd'); return dayIn(d, zone); } },
    Logger: { log: (m) => google.logs.push(String(m)) },
    logs: [],
  };
  vm.createContext(google);
  vm.runInContext(adsScript({ url: `${base}${syncPath}`, key }), google);

  vm.runInContext('main()', google);
  const up = uploads.find((u) => u.forConversions);
  assert.ok(up?.applied, 'the conversions are uploaded as offline conversions, and applied');
  assert.deepEqual(up.columns, ['Google Click ID', 'Conversion Name', 'Conversion Time', 'Conversion Value', 'Conversion Currency', 'Order ID']);
  assert.equal(up.opts.moneyInMicros, false);
  assert.equal(up.rows.length, 1);
  assert.equal(up.rows[0]['Google Click ID'], CLICK);
  assert.equal(up.rows[0]['Conversion Name'], 'AragoCor - Qualified lead');
  assert.match(up.rows[0]['Conversion Time'], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\+0000$/, 'a format Google takes');
  assert.equal(up.rows[0]['Conversion Value'], '', 'no value of its own: the conversion action’s value counts');
  assert.match(up.rows[0]['Order ID'], /^aragocor-\d+$/);
  assert.ok(queries.some((q) => q.includes(`segments.date = '${clickDay}'`)), 'the click is looked up on its day in the account’s time zone');
  assert.match(google.logs.at(-1), /2 campaign-days, 2 search terms, 1 clicks matched, 1 conversions uploaded/);

  const status = call('GET', '/ads/status');
  assert.equal(status.account.name, 'AragoCor Minerals');
  assert.equal(status.conversions.sent, 1);
  // What the script found in the account, for Setup.
  assert.equal(status.checks.auto_tagging, true);
  assert.deepEqual(status.checks.actions.map((a) => [a.key, a.found, a.ok]), [
    ['qualified', true, true], ['sample_shipped', true, true], ['quote_accepted', true, true], ['customer_paid', true, false],
  ]);
  const setupItem = call('GET', '/setup').items.find((i) => i.key === 'ads_actions');
  assert.equal(setupItem.state, 'warn');
  assert.match(setupItem.detail, /not an enabled “conversions from clicks” import: “AragoCor - Customer paid”/);
  const aqua = call('GET', '/ads/returns?days=90').campaigns.find((c) => c.campaign_id === '555');
  assert.equal(aqua.cost, 180.5);
  assert.equal(aqua.leads, 1);
  assert.equal(aqua.qualified, 1);
  assert.equal(aqua.companies[0].keyword, 'aragonite for fish farms');
  const terms = call('GET', '/ads/search-terms');
  assert.equal(terms.terms.find((t) => t.term === 'aragonite for fish farms').clicks, 12);
  assert.deepEqual(terms.wasted.map((t) => t.term), ['free sand']);

  // The next day: nothing uploaded twice, the known click not looked up again.
  uploads.length = 0;
  queries.length = 0;
  vm.runInContext('main()', google);
  assert.equal(uploads.length, 0);
  assert.ok(!queries.some((q) => /click_view/.test(q)));

  // A preview in Google Ads uploads nothing and marks nothing sent.
  call('POST', '/ads/conversions/resend', {});
  preview = true;
  vm.runInContext('main()', google);
  assert.equal(uploads.length, 0);
  assert.equal(call('GET', '/ads/status').conversions.pending, 1, 'still waiting for a real run');
  assert.match(google.logs.join('\n'), /A preview does not upload them/);

  // Nothing was missing, so nothing was changed in the account.
  assert.equal(mutations.length, 0, 'what is already there is left as it is');

  // A new account: no conversion actions for the uploads, auto-tagging off.
  // A preview only says what the first real run will do.
  state.actions = [{ name: 'Contact form (GA4)', type: 'GOOGLE_ANALYTICS_4_CUSTOM', status: 'ENABLED' }];
  state.autoTagging = false;
  google.logs.length = 0;
  vm.runInContext('main()', google);
  assert.equal(mutations.length, 0, 'a preview changes nothing');
  assert.match(google.logs.join('\n'), /The first real run makes the conversion action "AragoCor - Qualified lead"/);
  assert.match(google.logs.join('\n'), /The first real run turns auto-tagging on/);

  // The real run makes the four — imports of clicks, secondary, so nothing
  // changes what Google bids for — and turns auto-tagging on. Google takes
  // hours before a new action takes uploads, so the conversion waits a day.
  preview = false;
  uploads.length = 0;
  vm.runInContext('main()', google);
  const made = mutations.filter((m) => m.conversionActionOperation).map((m) => m.conversionActionOperation.create);
  assert.deepEqual(made.map((a) => a.name), ['AragoCor - Qualified lead', 'AragoCor - Sample shipped', 'AragoCor - Quote accepted', 'AragoCor - Customer paid']);
  for (const a of made) {
    assert.deepEqual([a.type, a.status, a.primaryForGoal, a.countingType, a.clickThroughLookbackWindowDays], ['UPLOAD_CLICKS', 'ENABLED', false, 'ONE_PER_CLICK', 90]);
    assert.equal(a.valueSettings.defaultCurrencyCode, 'USD');
  }
  assert.deepEqual(made.map((a) => [a.category, a.valueSettings.alwaysUseDefaultValue]),
    [['QUALIFIED_LEAD', true], ['QUALIFIED_LEAD', true], ['CONVERTED_LEAD', false], ['CONVERTED_LEAD', false]],
    'a quote or an invoice brings its amount; a lead or a sample has none');
  assert.deepEqual(mutations.find((m) => m.customerOperation).customerOperation,
    { update: { resourceName: 'customers/1234567890', autoTaggingEnabled: true }, updateMask: 'autoTaggingEnabled' });
  assert.equal(uploads.length, 0, 'held for tomorrow');
  assert.equal(call('GET', '/ads/status').conversions.pending, 1);
  assert.match(google.logs.at(-1), /set up in Google Ads: made the conversion action "AragoCor - Qualified lead"; .*"AragoCor - Customer paid"; turned auto-tagging on/);
  assert.equal(call('GET', '/setup').items.find((i) => i.key === 'ads_actions').state, 'done');

  // The day after, there is nothing to make, and the conversion goes.
  mutations.length = 0;
  vm.runInContext('main()', google);
  assert.equal(mutations.length, 0);
  assert.equal(uploads.find((u) => u.forConversions)?.rows.length, 1);
  assert.equal(call('GET', '/ads/status').conversions.pending, 0);

  // An account where Google will not take the category: made as Other. One
  // it refuses outright is reported, and the others are still made.
  state.actions = [];
  state.refuse = ['QUALIFIED_LEAD', 'AragoCor - Quote accepted'];
  mutations.length = 0;
  vm.runInContext('main()', google);
  const tried = mutations.map((m) => m.conversionActionOperation.create).map((a) => `${a.name}: ${a.category}`);
  assert.deepEqual(tried, [
    'AragoCor - Qualified lead: QUALIFIED_LEAD', 'AragoCor - Qualified lead: DEFAULT',
    'AragoCor - Sample shipped: QUALIFIED_LEAD', 'AragoCor - Sample shipped: DEFAULT',
    'AragoCor - Quote accepted: CONVERTED_LEAD', 'AragoCor - Quote accepted: DEFAULT',
    'AragoCor - Customer paid: CONVERTED_LEAD',
  ]);
  assert.deepEqual(state.actions.map((a) => a.name), ['AragoCor - Qualified lead', 'AragoCor - Sample shipped', 'AragoCor - Customer paid']);
  assert.match(google.logs.at(-1), /1 problem: Making the conversion action "AragoCor - Quote accepted": Google refused CONVERTED_LEAD/);

  // A wrong key stops it with the system's answer in Google's log.
  const wrong = vm.createContext({ ...google });
  vm.runInContext(adsScript({ url: `${base}${syncPath}`, key: 'not-the-key' }), wrong);
  assert.throws(() => vm.runInContext('main()', wrong), /answered 401: .*Bad or missing Google Ads script key/);
});
