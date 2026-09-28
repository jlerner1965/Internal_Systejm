// Search everything: one box finds a company, a document, a sample, a file,
// a link, a domain or spend by any word in it, and says where to go.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-search-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';

const { app } = require('../src/app');

let base, server, andrew, shane;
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
  andrew = await login('andrew');
  shane = await login('shane');
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

const find = async (q) => (await andrew('GET', `/search?q=${encodeURIComponent(q)}`)).body;
const group = (groups, kind) => groups.find((g) => g.kind === kind);

test('one letter is nothing; two find a company and say where it is', async () => {
  assert.deepEqual(await find('w'), []);
  const groups = await find('western');
  const companies = group(groups, 'company');
  assert.ok(companies, JSON.stringify(groups));
  const western = companies.items.find((i) => i.title === 'Western Landscape Supply');
  assert.ok(western);
  assert.match(western.to, /^\/customers\?open=\d+$/);
  assert.ok(companies.items.length <= 6);
});

test('a document, a sample, a file, a link, a domain and spend each come back in their own group', async () => {
  const geo = (await andrew('GET', '/customers')).body.find((c) => c.name === 'GEO');
  const bulk = (await andrew('GET', '/minerals')).body.find((m) => m.code === 'ARG-B');
  const sample = (await andrew('POST', '/samples', { customer_id: geo.id, mineral_id: bulk.id, quantity_lb: 25, purpose: 'Zebrafinder trial' })).body;
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  await andrew('POST', '/locker/files', { title: 'Zebrafinder logo', shelf: 'Brand', tags: 'logo', file_base64: PNG, file_format: 'png' });
  await andrew('POST', '/locker/links', { title: 'Zebrafinder tracker', url: 'https://example.com/z', category: 'Sales & bids' });
  await shane('POST', '/locker/domains', { domain: 'zebrafinder.example', purpose: 'A test domain' });
  await andrew('POST', '/expenses', { date: '2026-09-01', vendor: 'Zebrafinder Co', category: 'Marketing', amount: 12.5, purpose: 'Booth', site_code: 'CA-STK-01' });
  const quote = (await andrew('POST', '/documents', {
    doc_type: 'quote', title: 'Zebrafinder quotation', linked_type: 'customer', linked_id: geo.id,
    payload: { customerId: geo.id, lines: [{ description: 'Bulk', quantity: 1, unitPrice: 10 }] },
  })).body;

  const groups = await find('zebrafinder');
  assert.deepEqual(groups.map((g) => g.kind), ['company', 'document', 'sample', 'file', 'link', 'domain', 'expense'].filter((k) => k !== 'company'));
  assert.equal(group(groups, 'sample').items[0].title, `${sample.sample_no} — GEO`);
  assert.equal(group(groups, 'sample').items[0].to, `/samples?q=${encodeURIComponent(sample.sample_no)}`);
  assert.equal(group(groups, 'document').items[0].id, quote.id);
  assert.match(group(groups, 'document').items[0].to, /^\/quotes\?q=/);
  assert.equal(group(groups, 'file').items[0].sub, 'Brand · PNG');
  assert.equal(group(groups, 'link').items[0].href, 'https://example.com/z');
  assert.equal(group(groups, 'domain').items[0].title, 'zebrafinder.example');
  assert.equal(group(groups, 'expense').items[0].title, 'Zebrafinder Co — $12.50');
  assert.equal(group(groups, 'expense').items[0].to, '/expenses?q=Zebrafinder%20Co');
});

test('the person’s own % and _ are letters, not wildcards; nothing found is an empty list', async () => {
  assert.deepEqual(await find('%%'), []);
  assert.deepEqual(await find('__'), []);
  assert.deepEqual(await find('nothing-has-this-name'), []);
  const r = await fetch(`${base}/api/search?q=western`);
  assert.equal(r.status, 401, 'signed in only');
});

test('the feed is the newest lines on every company’s timeline', async () => {
  const feed = (await andrew('GET', '/dashboard/feed')).body;
  assert.ok(feed.length > 0);
  assert.ok(feed[0].customer);
  assert.ok(feed.some((a) => /Zebrafinder trial|Sample .* requested/.test(a.summary)), JSON.stringify(feed.slice(0, 3)));
  assert.ok(feed.length <= 30);
});
