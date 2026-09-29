// Google Ads, connected: won business becomes offline conversions by click
// id; the script in the Google Ads account syncs days, search terms and
// clicks with its own key; and the page sets cost beside what the ads
// brought in.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-ads-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';

const { app } = require('../src/app');
const { get, all, run } = require('../src/db');
const ads = require('../src/ads');

const PDF = Buffer.from('%PDF-1.4\n%fake\n').toString('base64');
let base, server;
const as = {};
async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: `${username}123` }),
  });
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  return async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
}
const script = async (method, body, key, extraHeaders = {}) => {
  const r = await fetch(`${base}/api/ads/sync`, {
    method, headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Ads-Key': key } : {}), ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};
const conv = (customerId, milestone) => get('SELECT * FROM ads_conversions WHERE customer_id = ? AND milestone = ?', customerId, milestone);

let reef, key;

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['shane', 'andrew']) as[u] = await login(u);
  // A lead from a Google ad click, through the website's way in.
  const inbound = (await as.shane('GET', '/notify/inbound')).body.key;
  const r = await fetch(`${base}/api/inbound/lead`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inbound-Key': inbound },
    body: JSON.stringify({ company: 'Reef Farms Hawaii', name: 'Kai', email: 'kai@reeffarms.example', message: 'Bulk quote',
      gclid: 'Cj0KCQjw_reef_click_0001', click_at: new Date(Date.now() - 5 * 864e5).toISOString(), landing_page: '/aragonite-sand' }),
  });
  reef = (await r.json()).id;
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('won business becomes a conversion by click id: a sample asked for, a quote accepted, an invoice paid — once each', async () => {
  const bulk = (await as.andrew('GET', '/minerals')).body.find((m) => m.code === 'ARG-B');
  await as.andrew('POST', '/samples', { customer_id: reef, mineral_id: bulk.id, quantity_lb: 50, purpose: 'Trial' });
  const q = conv(reef, 'qualified');
  assert.equal(q.status, 'pending');
  assert.equal(q.gclid, 'Cj0KCQjw_reef_click_0001');
  await as.andrew('POST', '/samples', { customer_id: reef, mineral_id: bulk.id, quantity_lb: 20, purpose: 'Second' });
  assert.equal(all('SELECT * FROM ads_conversions WHERE customer_id = ?', reef).length, 1, 'once per company');

  // A quote accepted, with its amount.
  const draft = (await as.andrew('POST', '/documents', {
    doc_type: 'quote', title: 'Quotation — Reef', linked_type: 'customer', linked_id: reef,
    payload: { customerId: reef, customer: { name: 'Reef Farms Hawaii' }, validUntil: '2031-03-01', lines: [{ description: 'Bulk', quantity: 2, unitPrice: 1500 }] },
  })).body;
  await as.shane('POST', `/documents/${draft.id}/number`);
  await as.shane('POST', `/documents/${draft.id}/issue`, { file_base64: PDF, file_format: 'pdf' });
  await as.andrew('POST', `/documents/${draft.id}/outcome`, { outcome: 'accepted' });
  const accepted = conv(reef, 'quote_accepted');
  assert.equal(accepted.status, 'pending');
  assert.equal(accepted.value, 3000);

  // The invoice raised from it, paid in full.
  const invoice = (await as.shane('POST', `/documents/${draft.id}/convert`, { issue_date: '2031-02-01' })).body;
  assert.ok(!conv(reef, 'customer_paid'), 'not until it is paid');
  const inv = (await as.shane('GET', `/invoices/${invoice.invoice_id}`)).body;
  const owed = inv.total ?? inv.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  await as.shane('POST', `/invoices/${invoice.invoice_id}/payments`, { date: '2031-02-10', amount: owed / 2 });
  assert.ok(!conv(reef, 'customer_paid'), 'part-paid is not yet a customer paid');
  await as.shane('POST', `/invoices/${invoice.invoice_id}/payments`, { date: '2031-02-20', amount: owed / 2 });
  const paid = conv(reef, 'customer_paid');
  assert.equal(paid.status, 'pending');
  assert.equal(paid.value, owed);
});

test('only an ad click counts; a click past Google’s window, or an iOS click, is kept as skipped with the reason', async () => {
  const western = (await as.andrew('GET', '/customers')).body.find((c) => c.name === 'Western Landscape Supply');
  assert.equal(ads.milestone(western.id, 'qualified'), null, 'no ad click, nothing to report');
  const old = (await as.andrew('POST', '/customers', { name: 'Old Click Co' })).body;
  run(`INSERT INTO lead_attribution (customer_id, gclid, click_at) VALUES (?, 'Cj0KCQjw_old_click_000', datetime('now', '-120 days'))`, old.id);
  assert.equal(ads.milestone(old.id, 'qualified').status, 'skipped');
  assert.match(conv(old.id, 'qualified').note, /more than 90 days old/);
  const ios = (await as.andrew('POST', '/customers', { name: 'iPhone Click Co' })).body;
  run(`INSERT INTO lead_attribution (customer_id, gbraid, click_at) VALUES (?, 'GBRAID_ios_click_0001', datetime('now', '-2 days'))`, ios.id);
  assert.match(ads.milestone(ios.id, 'qualified').note, /iOS click/);
  const fresh = (await as.andrew('POST', '/customers', { name: 'Fresh Click Co' })).body;
  run(`INSERT INTO lead_attribution (customer_id, gclid, click_at) VALUES (?, 'Cj0KCQjw_fresh_click_01', datetime('now', '-1 hours'))`, fresh.id);
  assert.equal(ads.milestone(fresh.id, 'qualified').status, 'pending');
  // By hand: a lead qualified on a call.
  assert.equal((await as.andrew('POST', `/ads/qualify/${western.id}`)).status, 400);
  const manual = (await as.andrew('POST', '/customers', { name: 'Manual Qualify Co' })).body;
  run(`INSERT INTO lead_attribution (customer_id, gclid, click_at) VALUES (?, 'Cj0KCQjw_manual_0001', datetime('now', '-1 days'))`, manual.id);
  assert.equal((await as.andrew('POST', `/ads/qualify/${manual.id}`)).body.milestone, 'qualified');
});

test('the script’s way in: its own key; GET says what to upload and which clicks to look up', async () => {
  assert.equal((await as.andrew('GET', '/ads/setup')).status, 403, 'the key is a manager’s to see');
  key = (await as.shane('GET', '/ads/setup')).body.key;
  assert.ok(key && key.length >= 24);
  assert.equal((await script('GET')).status, 401);
  assert.equal((await script('GET', undefined, 'wrong')).status, 401);
  const todo = (await script('GET', undefined, key)).body;
  const names = todo.conversions.map((c) => c.conversion_name);
  assert.ok(names.includes('AragoCor - Qualified lead') && names.includes('AragoCor - Quote accepted') && names.includes('AragoCor - Customer paid'));
  assert.ok(todo.conversions.every((c) => c.gclid && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\+0000$/.test(c.conversion_time)), 'Google’s time format');
  assert.ok(!todo.conversions.some((c) => c.gclid === 'Cj0KCQjw_old_click_000'), 'skipped ones are not sent');
  assert.ok(!todo.conversions.some((c) => c.gclid === 'Cj0KCQjw_fresh_click_01'), 'Google may not record a click under a day old, so it waits a day');
  assert.ok(todo.conversions.every((c) => c.order_id === `aragocor-${c.id}`), 'an order id, so a second send is not a second conversion');
  const reefClick = todo.clicks.find((c) => c.gclid === 'Cj0KCQjw_reef_click_0001');
  assert.match(reefClick.click_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, 'with its time, to find it on its day');

  // Names are the page's to set.
  assert.equal((await as.andrew('PUT', '/ads/conversion-names', { names: { qualified: 'x' } })).status, 403);
  await as.shane('PUT', '/ads/conversion-names', { names: { qualified: 'Lead — qualified', sample_shipped: '   ' } });
  const renamed = (await script('GET', undefined, key)).body.conversions.find((c) => c.gclid === 'Cj0KCQjw_reef_click_0001');
  assert.ok(renamed);
  const statusNames = (await as.andrew('GET', '/ads/status')).body.milestones;
  assert.equal(statusNames.find((m) => m.key === 'qualified').name, 'Lead — qualified');
  assert.equal(statusNames.find((m) => m.key === 'sample_shipped').name, 'AragoCor - Sample shipped', 'blank keeps the default');
});

test('the script’s POST: days roll up into the Ads page, search terms replace the last, clicks name the campaign, uploads are marked', async () => {
  const month = new Date().toISOString().slice(0, 7);
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  // A person's note on a campaign month survives the sync.
  const existing = (await as.andrew('POST', '/marketing/campaigns', { name: 'Aquaculture — search', status: 'active', monthly_budget: 1500 })).body;
  const noted = (await as.andrew('POST', '/marketing/ad-results', { campaign_id: existing.id, month, impressions: 1, clicks: 1, cost: 1, conversions: 0, notes: 'Trade show week' })).body;
  assert.ok(noted.id, JSON.stringify(noted));

  const todo = (await script('GET', undefined, key)).body;
  const sentIds = todo.conversions.map((c) => c.id);
  const body = {
    account: { id: '123-456-7890', name: 'AragoCor Minerals', currency: 'USD' },
    days: [
      { date: day(2), campaign_id: '111', campaign_name: 'Aquaculture — search', impressions: 900, clicks: 40, cost: 180.5, conversions: 2, conversion_value: 0 },
      { date: day(1), campaign_id: '111', campaign_name: 'Aquaculture — search', impressions: 800, clicks: 35, cost: 150, conversions: 1, conversion_value: 0 },
      { date: day(1), campaign_id: '222', campaign_name: 'Glass — search', impressions: 400, clicks: 12, cost: 130, conversions: 0, conversion_value: 0 },
      { date: 'not-a-date', campaign_id: '333', campaign_name: 'Junk' },
    ],
    search_terms: [
      { term: 'aragonite sand bulk', campaign_name: 'Aquaculture — search', impressions: 300, clicks: 20, cost: 90, conversions: 2 },
      { term: 'free aragonite sample', campaign_name: 'Aquaculture — search', impressions: 200, clicks: 15, cost: 60, conversions: 0 },
    ],
    clicks: [{ gclid: 'Cj0KCQjw_reef_click_0001', date: day(5), campaign_id: '111', campaign_name: 'Aquaculture — search', ad_group: 'Bulk', keyword: 'aragonite sand bulk', match_type: 'PHRASE' }],
    sent: sentIds,
  };
  const r = await script('POST', body, key, { 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.message, /3 campaign-days, 2 search terms, 1 clicks matched/);
  assert.equal(get(`SELECT COUNT(*) AS c FROM ads_daily`).c, 3, 'the junk row is dropped');
  const rolled = get(`SELECT r.* FROM ad_results r JOIN ad_campaigns c ON c.id = r.campaign_id WHERE c.name = 'Aquaculture — search' AND r.month = ?`, month);
  assert.equal(rolled.cost, 330.5);
  assert.equal(rolled.clicks, 75);
  assert.equal(rolled.notes, 'Trade show week', 'a person’s note stays');
  assert.ok(get(`SELECT id FROM ad_campaigns WHERE name = 'Glass — search'`), 'a campaign Google knows is added');
  assert.equal(all(`SELECT * FROM ads_conversions WHERE status = 'sent'`).length, sentIds.length);
  assert.equal((await script('GET', undefined, key)).body.clicks.some((c) => c.gclid === 'Cj0KCQjw_reef_click_0001'), false, 'a matched click is not asked for again');

  // A second sync replaces the search terms.
  await script('POST', { search_terms: [{ term: 'aragonite for reef tanks', campaign_name: 'Aquaculture — search', clicks: 3, cost: 9, conversions: 0 }] }, key);
  assert.deepEqual(all('SELECT term FROM ads_search_terms').map((t) => t.term), ['aragonite for reef tanks']);
  await script('POST', { search_terms: body.search_terms }, key);
  const terms = (await as.andrew('GET', '/ads/search-terms')).body;
  assert.deepEqual(terms.wasted.map((t) => t.term), ['free aragonite sample'], 'clicks and money, nothing to show');
  assert.deepEqual(terms.winners.map((t) => t.term), ['aragonite sand bulk']);
  assert.equal((await as.andrew('GET', '/ads/status')).body.connected, true);

  // Sent again, after the actions in Google Ads were missing or misnamed.
  assert.equal((await as.andrew('POST', '/ads/conversions/resend')).status, 403);
  assert.equal((await as.shane('POST', '/ads/conversions/resend')).body.queued, sentIds.length);
  assert.deepEqual((await script('GET', undefined, key)).body.conversions.map((c) => c.id), sentIds);
  await script('POST', { sent: sentIds }, key);
  assert.equal((await as.andrew('GET', '/ads/status')).body.conversions.pending, 1, 'only the fresh click still waits');
});

test('a search term Google reports once per ad group is one row, added together', () => {
  const p = ads.cleanPush({ search_terms: [
    { term: 'aragonite sand', campaign_name: 'A', impressions: 10, clicks: 3, cost: 1.5, conversions: 0 },
    { term: 'aragonite sand', campaign_name: 'A', impressions: 5, clicks: 2, cost: 2.25, conversions: 1 },
    { term: 'aragonite sand', campaign_name: 'B', impressions: 1, clicks: 1, cost: 1, conversions: 0 },
  ] });
  assert.equal(p.terms.length, 2);
  assert.deepEqual(p.terms[0], { term: 'aragonite sand', campaign_name: 'A', impressions: 15, clicks: 5, cost: 3.75, conversions: 1 });
});

test('what the ads bring in: cost beside leads, samples, quotes, customers and revenue, per campaign', async () => {
  const r = (await as.andrew('GET', '/ads/returns?days=90')).body;
  const aqua = r.campaigns.find((c) => c.campaign_name === 'Aquaculture — search');
  assert.equal(aqua.cost, 330.5);
  assert.equal(aqua.leads, 1, 'the Reef lead, by its click');
  assert.equal(aqua.qualified, 1);
  assert.equal(aqua.quotes, 1);
  assert.equal(aqua.customers, 1);
  assert.ok(aqua.revenue > 0);
  assert.equal(aqua.cost_per_lead, 330.5);
  assert.ok(aqua.roas > 1);
  assert.equal(aqua.companies[0].keyword, 'aragonite sand bulk');
  const glass = r.campaigns.find((c) => c.campaign_name === 'Glass — search');
  assert.equal(glass.leads, 0);
  assert.ok(r.total.cost >= 460.5);
  assert.ok(r.insights.some((i) => /Glass — search spent \$130 and brought no leads/.test(i.text)), JSON.stringify(r.insights));
});

test('what the script finds in the account: each conversion action by its exact name, a near miss named, auto-tagging', () => {
  const names = ads.conversionNames();
  const checks = ads.accountChecks({ auto_tagging: false, conversion_actions: [
    { name: names.qualified, type: 'UPLOAD_CLICKS', status: 'ENABLED' },
    { name: names.sample_shipped, type: 'UPLOAD_CLICKS', status: 'HIDDEN' },
    { name: 'Aragocor – quote ACCEPTED', type: 'UPLOAD_CLICKS', status: 'ENABLED' },
  ] }, names);
  assert.equal(checks.auto_tagging, false);
  const by = Object.fromEntries(checks.actions.map((a) => [a.key, a]));
  assert.equal(by.qualified.ok, true);
  assert.equal(by.sample_shipped.found, true);
  assert.equal(by.sample_shipped.ok, false, 'found, but not enabled');
  assert.equal(by.quote_accepted.found, false);
  assert.equal(by.quote_accepted.near, 'Aragocor – quote ACCEPTED', 'other capitals and dashes: a near miss');
  assert.equal(by.customer_paid.near, null);
  assert.equal(ads.accountChecks({ id: '1' }, names), null, 'an older script reports none');
});

test('a new script key retires the old one', async () => {
  const fresh = (await as.shane('POST', '/ads/setup/rotate')).body.key;
  assert.notEqual(fresh, key);
  assert.equal((await script('GET', undefined, key)).status, 401);
  assert.equal((await script('GET', undefined, fresh)).status, 200);
});
