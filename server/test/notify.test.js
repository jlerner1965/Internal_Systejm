// Notifications — who hears about what, and that the system raises the right
// event at the right moment without a mail service in the way.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-notify-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
delete process.env.RESEND_API_KEY;

const { app } = require('../src/app');
const { get, all, run } = require('../src/db');
const notify = require('../src/notify');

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

// Raising is fire-and-forget from a request; the log row lands a tick later.
const settle = () => new Promise((r) => setTimeout(r, 40));
const logged = (event) => all('SELECT * FROM notifications WHERE event = ? ORDER BY id', event);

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

test('everyone may read who is listening; only a manager may change it', async () => {
  assert.equal((await andrew('GET', '/notify/events')).status, 200);
  assert.equal((await andrew('GET', '/notify/recipients')).status, 200);
  assert.equal((await andrew('GET', '/notify/log')).status, 200);
  assert.equal((await andrew('POST', '/notify/recipients', { name: 'A', email: 'a@example.com', events: [] })).status, 403);
  assert.equal((await andrew('PUT', '/notify/settings', { spend_review_amount: 1 })).status, 403);
});

test('a recipient needs a name and a real address; unknown events are dropped; addresses are unique', async () => {
  assert.equal((await shane('POST', '/notify/recipients', { name: '', email: 'x@example.com' })).status, 400);
  assert.equal((await shane('POST', '/notify/recipients', { name: 'X', email: 'not-an-address' })).status, 400);
  const made = await shane('POST', '/notify/recipients', {
    name: 'Nick', email: 'Nick@Example.com', events: ['sample.requested', 'spend.over', 'made.up'],
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.email, 'nick@example.com', 'stored lower-case');
  assert.deepEqual(made.body.events, ['sample.requested', 'spend.over']);
  const dup = await shane('POST', '/notify/recipients', { name: 'Again', email: 'nick@example.com', events: [] });
  assert.equal(dup.status, 409);
});

test('a sample request emails whoever ticked it; with nobody ticked it is logged as such', async () => {
  const customers = (await andrew('GET', '/customers')).body;
  const minerals = (await andrew('GET', '/minerals')).body;
  const bulk = minerals.find((m) => m.code === 'ARG-B');
  const body = { customer_id: customers[0].id, mineral_id: bulk.id, quantity_lb: 500, purpose: 'Big trial' };

  const r = await andrew('POST', '/samples', body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await settle();
  const rows = logged('sample.requested');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'logged', 'Nick ticked it, so it went to him — logged because no mail service is set');
  assert.deepEqual(JSON.parse(rows[0].to_emails), ['nick@example.com']);
  assert.match(rows[0].subject, /500 lb/);
  assert.match(rows[0].body, /needs a manager/);

  // Pause Nick: the next one has nobody listening.
  const nick = (await shane('GET', '/notify/recipients')).body.find((p) => p.email === 'nick@example.com');
  await shane('PUT', `/notify/recipients/${nick.id}`, { ...nick, active: false });
  await andrew('POST', '/samples', body);
  await settle();
  assert.equal(logged('sample.requested').at(-1).status, 'nobody');
  await shane('PUT', `/notify/recipients/${nick.id}`, { ...nick, active: true });
});

test('spend at or over the review figure is raised; under it is not; a draft is not until submitted', async () => {
  assert.equal((await shane('GET', '/notify/settings')).body.spend_review_amount, 2500, 'the default');
  assert.equal((await shane('PUT', '/notify/settings', { spend_review_amount: -1 })).status, 400);
  assert.equal((await shane('PUT', '/notify/settings', { spend_review_amount: 1000 })).status, 200);

  const expense = (over) => ({
    date: '2026-09-10', vendor: 'Trade show co', category: 'Marketing', amount: over ? 1000 : 999.99,
    purpose: 'Booth at the aquaculture expo', site_code: 'CA-STK-01',
  });
  await andrew('POST', '/expenses', expense(false));
  await settle();
  assert.equal(logged('spend.over').length, 0, 'under the figure');

  const over = await andrew('POST', '/expenses', expense(true));
  assert.equal(over.status, 201, JSON.stringify(over.body));
  await settle();
  assert.equal(logged('spend.over').length, 1, 'at the figure');
  assert.match(logged('spend.over')[0].subject, /Trade show co \$1000\.00/);

  const draft = await andrew('POST', '/expenses', { ...expense(true), draft: true });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  await settle();
  assert.equal(logged('spend.over').length, 1, 'a draft raises nothing');
  const submitted = await andrew('POST', `/expenses/${draft.body.id}/submit`);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  await settle();
  assert.equal(logged('spend.over').length, 2, 'until it is submitted');
});

test('the sweep raises each waiting thing once, and only once', async () => {
  // A request left waiting: backdate one so it has waited over a day.
  const customers = (await andrew('GET', '/customers')).body;
  const bulk = (await andrew('GET', '/minerals')).body.find((m) => m.code === 'ARG-B');
  const made = (await andrew('POST', '/samples', { customer_id: customers[0].id, mineral_id: bulk.id, quantity_lb: 900, purpose: 'Waiting' })).body;
  assert.equal(made.status, 'requested');
  run(`UPDATE samples SET created_at = datetime('now', '-2 days') WHERE id = ?`, made.id);
  // A domain about to lapse.
  const domain = (await shane('POST', '/locker/domains', { domain: 'lapsing.example', expires_on: '2000-01-01', auto_renew: false })).body;

  const first = await shane('POST', '/notify/sweep');
  assert.equal(first.status, 200);
  const events = first.body.map((n) => `${n.event}:${n.ref_type}:${n.ref_id}`);
  assert.ok(events.includes(`sample.waiting:sample:${made.id}`), events.join(' '));
  assert.ok(events.includes(`domain.expiring:domain:${domain.id}`), events.join(' '));

  const second = await shane('POST', '/notify/sweep');
  assert.equal(second.body.filter((n) => n.event === 'sample.waiting' && n.ref_id === made.id).length, 0, 'raised once');
  assert.equal(second.body.filter((n) => n.event === 'domain.expiring').length, 0);
  assert.equal(logged('sample.waiting').filter((n) => n.ref_id === made.id).length, 1);
});

test('a test send goes to the one address given and is logged', async () => {
  assert.equal((await shane('POST', '/notify/test', { email: 'nope' })).status, 400);
  const r = await shane('POST', '/notify/test', { email: 'me@example.com' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'logged');
  assert.deepEqual(JSON.parse(r.body.to_emails), ['me@example.com']);
});

test('a mail problem never fails the request that raised it', async () => {
  // A key is set but the service is unreachable: the sample is still created,
  // and the log says the mail failed.
  process.env.RESEND_API_KEY = 'test-key';
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes('api.resend.com')) throw new Error('no route to host');
    return realFetch(url, opts);
  };
  try {
    const customers = (await andrew('GET', '/customers')).body;
    const bulk = (await andrew('GET', '/minerals')).body.find((m) => m.code === 'ARG-B');
    const r = await andrew('POST', '/samples', { customer_id: customers[0].id, mineral_id: bulk.id, quantity_lb: 10, purpose: 'Mail down' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    await settle();
    const last = logged('sample.requested').at(-1);
    assert.equal(last.status, 'failed');
    assert.match(last.error, /no route to host/);
  } finally {
    global.fetch = realFetch;
    delete process.env.RESEND_API_KEY;
  }
  assert.equal(notify.EVENTS.length, 12);
  assert.ok(get('SELECT value FROM settings WHERE key = ?', 'spend_review_amount'));
});

test('a manager connects mail from the page: the key is kept but never shown, mail goes out with it, the sender is editable', async () => {
  assert.equal((await andrew('PUT', '/notify/mail', { resend_key: 're_1234567890abc' })).status, 403);
  assert.equal((await shane('PUT', '/notify/mail', {})).status, 400);
  assert.equal((await shane('PUT', '/notify/mail', { resend_key: 'sk_live_not_resend' })).status, 400);
  assert.equal((await shane('PUT', '/notify/mail', { notify_from: 'not an address' })).status, 400);
  assert.equal((await shane('GET', '/notify/settings')).body.notify_from, 'AragoCor System <system@aragocorminerals.com>', 'the default sender');

  const saved = await shane('PUT', '/notify/mail', { resend_key: ' re_TestKey_123456 ', notify_from: 'AragoCor Team <team@aragocorminerals.com>' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.mail_configured, true);
  assert.equal(saved.body.mail_source, 'app');
  assert.equal(saved.body.notify_from, 'AragoCor Team <team@aragocorminerals.com>');
  assert.doesNotMatch(JSON.stringify((await andrew('GET', '/notify/settings')).body), /re_TestKey/, 'never shown back');

  const realFetch = global.fetch;
  const sent = [];
  global.fetch = async (url, opts) => {
    if (String(url).includes('api.resend.com')) {
      sent.push({ auth: opts.headers.Authorization, body: JSON.parse(opts.body) });
      return new Response('{"id":"x"}', { status: 200 });
    }
    return realFetch(url, opts);
  };
  try {
    assert.equal((await shane('POST', '/notify/test', { email: 'me@example.com' })).body.status, 'sent');
  } finally {
    global.fetch = realFetch;
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].auth, 'Bearer re_TestKey_123456');
  assert.equal(sent[0].body.from, 'AragoCor Team <team@aragocorminerals.com>');

  const off = await shane('DELETE', '/notify/mail/key');
  assert.equal(off.body.mail_configured, false);
  assert.equal((await shane('POST', '/notify/test', { email: 'me@example.com' })).body.status, 'logged');
});


test('the Google Ads script gone quiet for two days is raised once for each time it stops', async () => {
  run(`INSERT INTO sync_runs (source, ok, message, ran_at) VALUES ('google_ads', 1, 'fine', datetime('now', '-3 days'))`);
  const first = (await shane('POST', '/notify/sweep')).body;
  const stopped = first.filter((n) => n.event === 'ads.stopped');
  assert.equal(stopped.length, 1);
  assert.match(stopped[0].subject, /Google Ads has stopped syncing/);
  assert.equal((await shane('POST', '/notify/sweep')).body.filter((n) => n.event === 'ads.stopped').length, 0, 'once');
  // It runs again, then stops again: a new alert.
  run(`INSERT INTO sync_runs (source, ok, message, ran_at) VALUES ('google_ads', 1, 'fine', datetime('now', '-50 hours'))`);
  assert.equal((await shane('POST', '/notify/sweep')).body.filter((n) => n.event === 'ads.stopped').length, 1);
  // Running as it should: nothing.
  run(`INSERT INTO sync_runs (source, ok, message) VALUES ('google_ads', 1, 'fine')`);
  assert.equal((await shane('POST', '/notify/sweep')).body.filter((n) => n.event === 'ads.stopped').length, 0);
});
