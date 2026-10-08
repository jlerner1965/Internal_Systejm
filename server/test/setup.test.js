// Setup: every connection the system needs, checked from what it can see —
// each step turns done (or needs a look) as the real thing happens, and the
// Worker's port says exactly the same.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-setup-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';
delete process.env.RESEND_API_KEY;

const { app } = require('../src/app');
const { run } = require('../src/db');
const backups = require('../src/backups');
const { composeSetup, inboundFacts, wayIn } = require('../src/setup');
const { createVerifier, useVerifier } = require('../src/website-token');
const { claims, sign, jwksFetch } = require('./vercel-oidc');

// The mail service, stood in for: it takes everything.
const realFetch = global.fetch;
global.fetch = async (url, opts) => (String(url).startsWith('https://api.resend.com/')
  ? new Response('{"id":"re_1"}', { status: 200 })
  : realFetch(url, opts));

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
const itemOf = async (key, who = 'andrew') => (await as[who]('GET', '/setup')).body.items.find((i) => i.key === key);

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['admin', 'shane', 'andrew']) as[u] = await login(u);
});
test.after(() => {
  useVerifier(null);
  global.fetch = realFetch;
  delete process.env.RESEND_API_KEY;
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('a fresh system: everything still to do, and nothing counted twice', async () => {
  const s = (await as.andrew('GET', '/setup')).body;
  assert.equal(s.done, 0);
  assert.equal(s.left, s.total);
  assert.deepEqual(s.items.map((i) => i.key), ['mail', 'alerts', 'website', 'analytics', 'ads', 'ads_actions', 'backups', 'emails', 'passwords', 'chat', 'my_email']);
  assert.equal(s.total, 9, 'the essentials and the team; the optional and your own are not counted');
  assert.ok(s.items.every((i) => i.state === 'todo' && i.link && i.detail));
  const website = s.items.find((i) => i.key === 'website');
  assert.match(website.detail, /has not reached the system yet — it checks in by itself each morning/);
  assert.doesNotMatch(website.detail, /key/i, 'nothing to copy');
});

test('each step turns done as the real thing happens', async () => {
  process.env.RESEND_API_KEY = 're_test';
  assert.equal((await itemOf('mail')).state, 'done');
  assert.match((await itemOf('mail')).detail, /Sending as AragoCor System <system@aragocorminerals\.com>/);

  // Someone for alerts, but not for new leads: a look; with new leads ticked: done.
  const r = await as.shane('POST', '/notify/recipients', { name: 'Andrew', email: 'andrew@aragocorminerals.com', events: ['quote.accepted'] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await itemOf('alerts')).state, 'warn');
  await as.shane('PUT', `/notify/recipients/${r.body.id}`, { name: 'Andrew', email: 'andrew@aragocorminerals.com', events: ['quote.accepted', 'lead.new'], active: true });
  assert.equal((await itemOf('alerts')).state, 'done');
  assert.match((await itemOf('alerts')).detail, /Andrew hears about new leads/);

  // A lead through the website's way in; then a new key, which the website does not have yet.
  const { key } = (await as.shane('GET', '/notify/inbound')).body;
  const lead = await fetch(`${base}/api/inbound/lead`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inbound-Key': key }, body: JSON.stringify({ company: 'Setup Test Co', message: 'Hi' }),
  });
  assert.equal(lead.status, 201);
  const website = await itemOf('website');
  assert.equal(website.state, 'done');
  assert.ok(website.at, 'with when the last one came');
  run(`UPDATE settings SET value = datetime('now', '-1 hours'), updated_at = datetime('now', '-1 hours') WHERE key = 'inbound_last_at'`);
  await as.shane('POST', '/notify/inbound/rotate', {});
  const rotated = await itemOf('website');
  assert.equal(rotated.state, 'warn');
  assert.match(rotated.detail, /The key was changed after the website last came in with it/);
  assert.equal(rotated.how, 'website_key', 'with the steps to put the key on Vercel');
  assert.equal((await as.shane('GET', '/notify/inbound')).body.website_via, 'key', 'and Notify says the website uses it');

  backups.nightly();
  assert.equal((await itemOf('backups')).state, 'done');

  // Starter passwords: the one step an admin confirms by hand.
  assert.equal((await as.andrew('PUT', '/setup/manual/passwords', { done: true })).status, 403);
  assert.equal((await as.admin('PUT', '/setup/manual/nonsense', { done: true })).status, 404);
  const confirmed = (await as.admin('PUT', '/setup/manual/passwords', { done: true })).body.items.find((i) => i.key === 'passwords');
  assert.equal(confirmed.state, 'done');
  assert.match(confirmed.detail, /Confirmed by System Administrator/);
  assert.equal((await as.admin('PUT', '/setup/manual/passwords', { done: false })).body.items.find((i) => i.key === 'passwords').state, 'todo');

  // Your own email.
  assert.equal((await itemOf('my_email')).state, 'todo');
  await as.andrew('PUT', '/people/me', { email: 'andrew@aragocorminerals.com' });
  assert.equal((await itemOf('my_email')).state, 'done');
  assert.match((await itemOf('emails')).detail, /1 of 6 — still without one/);

  // A send that fails turns email to "needs a look", with the reason.
  run(`INSERT INTO notifications (event, subject, body, to_emails, status, error) VALUES ('lead.new', 'x', 'x', '[]', 'failed', 'The domain is not verified')`);
  const failing = await itemOf('mail');
  assert.equal(failing.state, 'warn');
  assert.match(failing.detail, /The last email did not go: The domain is not verified/);
  run(`INSERT INTO notifications (event, subject, body, to_emails, status) VALUES ('lead.new', 'x', 'x', '[]', 'sent')`);

  const s = (await as.andrew('GET', '/setup')).body;
  assert.equal(s.done, 3, 'mail, alerts and backups');
  assert.equal(s.left, s.total - 3);
});

test('the website ticks on its daily check alone; signed by Vercel, the key it had must go', async () => {
  run(`DELETE FROM settings WHERE key IN ('inbound_last_at', 'inbound_last_via', 'inbound_checked_at', 'inbound_checked_via', 'inbound_signed_since')`);
  assert.equal((await itemOf('website')).state, 'todo');
  assert.equal((await as.shane('GET', '/notify/inbound')).body.website_via, null);

  // The key was made before the website first came in signed: it may still be on Vercel.
  run(`UPDATE settings SET updated_at = datetime('now', '-1 days') WHERE key = 'inbound_key'`);
  useVerifier(createVerifier({ fetch: jwksFetch() }));
  const signedCheck = (headers = {}) => fetch(`${base}/api/inbound/check`, { method: 'POST', headers: { Authorization: `Bearer ${sign(claims())}`, ...headers } });
  assert.equal((await signedCheck()).status, 200);
  const checked = await itemOf('website');
  assert.equal(checked.state, 'warn', 'a check, and no lead — but the old key still works');
  assert.equal(checked.at_label, 'last heard from');
  assert.ok(checked.at);
  assert.match(checked.detail, /The website no longer needs the key, but the one it had still works — delete INTERNAL_LEADS_KEY on Vercel, then make a new key/);
  assert.equal(checked.how, 'website_old_key');
  assert.equal((await as.shane('GET', '/notify/inbound')).body.website_via, 'vercel');

  // Whoever read that key on Vercel cannot check in with it to clear the warning.
  const { key } = (await as.shane('GET', '/notify/inbound')).body;
  const keyOnlyCheck = () => fetch(`${base}/api/inbound/check`, { method: 'POST', headers: { 'X-Inbound-Key': key } });
  assert.deepEqual(await (await keyOnlyCheck()).json(), { ok: true, via: 'key' });
  assert.deepEqual(await itemOf('website'), checked, 'the same warning, word for word');
  assert.equal((await as.shane('GET', '/notify/inbound')).body.website_via, 'vercel', 'nor tell Notify the website uses the key');

  // Still sending it beside the token: the key is on Vercel, and has to go.
  assert.equal((await signedCheck({ 'X-Inbound-Key': key })).status, 200);
  const keyed = await itemOf('website');
  assert.equal(keyed.state, 'warn');
  assert.equal(keyed.detail, 'INTERNAL_LEADS_KEY is still set on Vercel — delete it there, then make a new key');
  assert.equal(keyed.how, 'website_old_key');
  assert.equal((await keyOnlyCheck()).status, 200);
  assert.deepEqual(await itemOf('website'), keyed, 'the key alone clears nothing');
  assert.equal((await as.shane('GET', '/notify/inbound')).body.website_via, 'vercel+key');

  // Deleted on Vercel and a new key made, hours after the check: done at once —
  // what the website sent beside its token no longer works — with no key to keep in step.
  run(`UPDATE settings SET value = datetime('now', '-3 hours') WHERE key = 'inbound_checked_at'`);
  await as.shane('POST', '/notify/inbound/rotate', {});
  const rotated = await itemOf('website');
  assert.equal(rotated.state, 'done', 'without waiting for the next morning’s check');
  assert.match(rotated.detail, /Vercel signs each request, so there is no key to keep in step/);
  assert.equal((await as.shane('GET', '/notify/inbound')).body.website_via, 'vercel', 'and Notify asks for no second new key');
  assert.equal((await signedCheck()).status, 200);
  assert.equal((await itemOf('website')).state, 'done');

  // A new key after the check: nothing for the website to change.
  run(`UPDATE settings SET value = datetime('now', '-1 hours') WHERE key = 'inbound_checked_at'`);
  await as.shane('POST', '/notify/inbound/rotate', {});
  assert.equal((await itemOf('website')).state, 'done', 'the website does not use the key');
  // Nor were the key the last way noted: once the website has come in signed,
  // it is never asked to put a key back on Vercel.
  run(`UPDATE settings SET value = 'key' WHERE key = 'inbound_checked_via'`);
  assert.equal((await itemOf('website')).state, 'done');
  assert.equal((await as.shane('GET', '/notify/inbound')).body.website_via, 'vercel');
  run(`UPDATE settings SET value = 'vercel' WHERE key = 'inbound_checked_via'`);

  // Another form tool's lead with the key, after the check, then a new key:
  // only the website makes the check, so its way is the one that counts.
  const { key: current } = (await as.shane('GET', '/notify/inbound')).body;
  const lead = await fetch(`${base}/api/inbound/lead`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inbound-Key': current }, body: JSON.stringify({ company: 'Setup Wix Co' }),
  });
  assert.equal(lead.status, 201);
  run(`UPDATE settings SET updated_at = datetime('now', '+1 minutes') WHERE key = 'inbound_key'`);
  const wix = await itemOf('website');
  assert.equal(wix.state, 'done', 'a key changed after a Wix lead asks nothing of the website');
  assert.match(wix.detail, /Vercel signs each request/);
  assert.equal((await as.shane('GET', '/notify/inbound')).body.website_via, 'vercel');

  // The morning check stops: two days without it needs a look, whatever else came in.
  run(`UPDATE settings SET value = datetime('now', '-3 days') WHERE key = 'inbound_checked_at'`);
  const quiet = await itemOf('website');
  assert.equal(quiet.state, 'warn');
  assert.match(quiet.detail, /morning check has not come in for two days — www\.aragocorminerals\.com\/api\/health says why/);
  assert.equal(quiet.how, 'website_quiet');
  run(`UPDATE settings SET value = datetime('now', '-1 days') WHERE key = 'inbound_checked_at'`);
  assert.equal((await itemOf('website')).state, 'done', 'one missed morning is fine');
});

test('the Worker’s checks say exactly the same', async () => {
  const worker = await import(path.join(__dirname, '../../worker/src/setup.js'));
  // WP-7 gave the Worker two checks of its own (server errors, the hourly
  // jobs) and a shorter website silence (26 hours, "for over a day"); this
  // frozen server keeps its own. Everything else still says exactly the same.
  const WORKER_ONLY = ['errors', 'jobs'];
  const asServer = (out) => {
    const items = out.items.filter((i) => !WORKER_ONLY.includes(i.key))
      .map((i) => (i.key === 'website' ? { ...i, detail: i.detail.replace('for over a day', 'for two days') } : i))
      // WP-8 judges backups by the newest night saved whole, and says so.
      .map((i) => (i.key === 'backups' ? { ...i, detail: i.detail.replace('The latest whole one is', 'The latest is').replace('the first whole night of each month', 'the first of each month') } : i))
      // Item 24 switched off mentions and tasks, so the email lines speak of reminders.
      .map((i) => (['emails', 'my_email'].includes(i.key) ? { ...i, detail: i.detail.replace('reminders, the morning email', 'mentions, tasks, the morning email').replace('so reminders and replies', 'so mentions, tasks and replies') } : i));
    const counted = items.filter((i) => ['essentials', 'team'].includes(i.group));
    const done = counted.filter((i) => i.state === 'done').length;
    return { items, done, total: counted.length, left: counted.length - done };
  };
  const facts = {
    mailKey: true, sender: 'AragoCor System <system@aragocorminerals.com>', lastMail: { status: 'failed', error: 'domain not verified' }, lastSent: '2031-06-01 10:00:00',
    recipients: [{ name: 'Andrew', events: ['lead.new'] }, { name: 'Nick', events: ['spend.over'] }],
    inboundLast: '2031-06-02 10:00:00', inboundKeyAt: '2031-06-03 10:00:00',
    ga: { mode: 'key', account_email: 'svc@x.iam.gserviceaccount.com', property_id: '555034543', configured: true, last_run: { ok: 1, ran_at: '2031-06-04 14:00:00', message: 'ok' } },
    ads: {
      connected: true, last_run: { ok: 1, ran_at: new Date().toISOString().slice(0, 19).replace('T', ' '), message: 'ok' }, account: { name: 'AragoCor', id: '1-2-3' },
      checks: { auto_tagging: false, actions: [{ key: 'qualified', name: 'AragoCor - Qualified lead', found: false, ok: false }] },
    },
    latestBackup: '2031-06-01', team: [{ full_name: 'A', email: 'a@b.c' }, { full_name: 'B', email: null }],
    marks: {}, chat: { chat_configured: true, chat_kind: 'slack' }, myEmail: null, today: '2031-06-05',
  };
  assert.deepEqual(asServer(worker.composeSetup(facts)), composeSetup(facts));
  // A near miss is named, on both.
  const near = { ...facts, ads: { ...facts.ads, checks: { auto_tagging: true, actions: [{ key: 'customer_paid', name: 'AragoCor - Customer paid', found: false, ok: false, near: 'Aragocor - customer paid' }] } } };
  assert.deepEqual(asServer(worker.composeSetup(near)), composeSetup(near));
  assert.match(composeSetup(near).items.find((i) => i.key === 'ads_actions').detail, /Google Ads has “Aragocor - customer paid” — make the two names match/);
  // The website: heard from by its check (Vercel-signed), by a lead, or not yet.
  const signed = { ...facts, inboundCheckedAt: '2031-06-04 07:00:00', inboundVia: 'vercel' };
  assert.deepEqual(asServer(worker.composeSetup(signed)), composeSetup(signed));
  const site = composeSetup(signed).items.find((i) => i.key === 'website');
  assert.deepEqual([site.state, site.at, site.at_label], ['done', '2031-06-04 07:00:00', 'last heard from']);
  const checkedOnly = { ...facts, inboundLast: null, inboundCheckedAt: '2031-06-04 07:00:00', inboundVia: 'vercel' };
  assert.deepEqual(asServer(worker.composeSetup(checkedOnly)), composeSetup(checkedOnly));
  const unheard = { ...facts, inboundLast: null, inboundCheckedAt: null, inboundVia: null };
  assert.deepEqual(asServer(worker.composeSetup(unheard)), composeSetup(unheard));
  assert.equal(composeSetup(unheard).items.find((i) => i.key === 'website').state, 'todo');
  const hoursAgo = (h) => new Date(Date.now() - h * 36e5).toISOString().slice(0, 19).replace('T', ' ');
  const websiteOf = (f) => {
    assert.deepEqual(asServer(worker.composeSetup(f)), composeSetup(f));
    const w = composeSetup(f).items.find((i) => i.key === 'website');
    return `${w.state}:${w.how}`;
  };
  const recent = { ...facts, inboundLast: null, inboundCheckedAt: hoursAgo(2), inboundKeyAt: hoursAgo(30 * 24), inboundSignedSince: hoursAgo(20 * 24) };
  assert.equal(websiteOf({ ...recent, inboundVia: 'vercel+key' }), 'warn:website_old_key', 'the key still sent beside the token');
  assert.equal(websiteOf({ ...recent, inboundVia: 'vercel' }), 'warn:website_old_key', 'the key from before the token, never replaced');
  assert.equal(websiteOf({ ...recent, inboundVia: 'vercel', inboundKeyAt: hoursAgo(1) }), 'done:website', 'replaced since');
  assert.equal(websiteOf({ ...recent, inboundVia: 'vercel', inboundKeyAt: null }), 'done:website', 'never made');
  assert.equal(websiteOf({ ...recent, inboundVia: 'vercel', inboundKeyAt: hoursAgo(1), inboundCheckedAt: hoursAgo(40 * 24) }), 'warn:website_quiet', 'a check forty days old');
  assert.equal(websiteOf({ ...recent, inboundVia: 'key', inboundKeyAt: hoursAgo(1), inboundSignedSince: null }), 'warn:website_key', 'never signed, and the key changed since');
  // The key sent beside the token is replaced: nothing is left to delete.
  const keyedThen = { ...recent, inboundVia: 'vercel+key', inboundCheckedAt: hoursAgo(3), inboundSignedSince: hoursAgo(10 * 24) };
  assert.equal(websiteOf({ ...keyedThen, inboundKeyAt: hoursAgo(1) }), 'done:website', 'a new key since that check');
  assert.equal(websiteOf({ ...keyedThen, inboundKeyAt: hoursAgo(5) }), 'warn:website_old_key', 'the key it sent is still the key');
  // Signed once, the key alone never speaks for the website again: it could be anyone's who read it on Vercel.
  assert.equal(websiteOf({ ...recent, inboundVia: 'key' }), 'warn:website_old_key', 'the key from before the token still has to go');
  assert.equal(websiteOf({ ...recent, inboundVia: 'key', inboundKeyAt: hoursAgo(1) }), 'done:website', 'and a new key is not asked for on Vercel');
  const wayOf = (f) => {
    assert.equal(worker.wayIn(f), wayIn(f));
    return wayIn(f);
  };
  assert.equal(wayOf({ ...keyedThen, inboundKeyAt: hoursAgo(5) }), 'vercel+key');
  assert.equal(wayOf({ ...keyedThen, inboundKeyAt: hoursAgo(1) }), 'vercel', 'Notify asks for no second new key');
  assert.equal(wayOf({ ...recent, inboundVia: 'key' }), 'vercel');
  assert.equal(wayOf({ ...recent, inboundVia: 'key', inboundSignedSince: null }), 'key');
  assert.equal(wayOf({ inboundLast: hoursAgo(2) }), 'key', 'before it said, always the key');
  assert.equal(wayOf({}), null);
  // Via is the check's whenever there is one; a lead's only without.
  const rows = (o) => Object.entries(o).map(([key, value]) => ({ key, value }));
  const probe = rows({ inbound_checked_at: '2031-06-04 07:00:00', inbound_checked_via: 'vercel', inbound_last_at: '2031-06-04 12:00:00', inbound_last_via: 'key', inbound_signed_since: '2031-06-01 07:00:00' });
  assert.deepEqual(worker.inboundFacts(probe), inboundFacts(probe));
  assert.equal(inboundFacts(probe).inboundVia, 'vercel', 'a Wix lead after the check does not speak for the website');
  const probed = { ...facts, ...inboundFacts(probe), inboundKeyAt: '2031-06-04 13:00:00' };
  assert.deepEqual(asServer(worker.composeSetup(probed)), composeSetup(probed));
  assert.equal(composeSetup(probed).items.find((i) => i.key === 'website').detail, 'The website’s form reaches the system — Vercel signs each request, so there is no key to keep in step');
  assert.equal(inboundFacts(rows({ inbound_last_at: '2031-06-04 12:00:00', inbound_last_via: 'key' })).inboundVia, 'key', 'no check yet: the lead’s');
  // Google Analytics through the Google script: done while it sends, a look once it goes quiet.
  const sqlAgo = (h) => new Date(Date.now() - h * 36e5).toISOString().slice(0, 19).replace('T', ' ');
  const script = { mode: 'script', account_email: null, script_account: 'shane@aragocorminerals.com', property_id: '555034543', configured: true };
  const fresh = { ...facts, ga: { ...script, last_run: { ok: 1, ran_at: sqlAgo(2), message: 'ok' } } };
  const quiet = { ...facts, ga: { ...script, last_run: { ok: 1, ran_at: sqlAgo(40), message: 'ok' } } };
  const unset = { ...facts, ga: { mode: null, account_email: null, script_account: null, property_id: '555034543', configured: false, last_run: null } };
  // The account it sent as, but no run of it here — as after restoring a backup.
  const unheardGa = { ...facts, ga: { ...script, last_run: null } };
  for (const f of [fresh, quiet, unset, unheardGa]) assert.deepEqual(asServer(worker.composeSetup(f)), composeSetup(f));
  const ga = (f) => composeSetup(f).items.find((i) => i.key === 'analytics');
  assert.deepEqual([ga(fresh).state, ga(fresh).detail], ['done', 'Reading through the Google script, as shane@aragocorminerals.com']);
  assert.equal(ga(quiet).state, 'warn');
  assert.match(ga(quiet).detail, /has not sent anything for over a day — script\.google\.com → the project → Executions/);
  assert.deepEqual([ga(unset).state, ga(unset).detail], ['todo', 'Not connected yet — a Google script connects it, no key file needed']);
  assert.deepEqual([ga(unheardGa).state, ga(unheardGa).detail], ['warn', 'The Google script has not sent anything yet — copy it again, paste it over the old one at script.google.com and run setUp']);
  assert.equal(ga(facts).detail, 'Reading as svc@x.iam.gserviceaccount.com');
  const words = composeSetup(facts).items.map((i) => `${i.key}:${i.state}`);
  assert.deepEqual(words, ['mail:warn', 'alerts:done', 'website:warn', 'analytics:done', 'ads:done', 'ads_actions:warn', 'backups:warn', 'emails:todo', 'passwords:todo', 'chat:done', 'my_email:todo']);
});
