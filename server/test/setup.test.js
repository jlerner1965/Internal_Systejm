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
const { composeSetup } = require('../src/setup');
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
  assert.match(rotated.detail, /The key was changed after the last website lead/);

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

test('the website ticks on its daily check alone, and a Vercel-signed site has no key to keep in step', async () => {
  run(`DELETE FROM settings WHERE key IN ('inbound_last_at', 'inbound_last_via', 'inbound_checked_at', 'inbound_checked_via')`);
  assert.equal((await itemOf('website')).state, 'todo');

  useVerifier(createVerifier({ fetch: jwksFetch() }));
  const check = await fetch(`${base}/api/inbound/check`, { method: 'POST', headers: { Authorization: `Bearer ${sign(claims())}` } });
  assert.equal(check.status, 200);
  const checked = await itemOf('website');
  assert.equal(checked.state, 'done', 'a check, and no lead');
  assert.equal(checked.at_label, 'last heard from');
  assert.ok(checked.at);
  assert.match(checked.detail, /Vercel signs each request, so there is no key to keep in step/);

  // A new key after it: nothing for the website to change.
  run(`UPDATE settings SET value = datetime('now', '-1 hours') WHERE key = 'inbound_checked_at'`);
  await as.shane('POST', '/notify/inbound/rotate', {});
  assert.equal((await itemOf('website')).state, 'done', 'the website does not use the key');
  // Had it come in with the key, the same change would need a look.
  run(`UPDATE settings SET value = 'key' WHERE key = 'inbound_checked_via'`);
  assert.equal((await itemOf('website')).state, 'warn');
  run(`UPDATE settings SET value = 'vercel' WHERE key = 'inbound_checked_via'`);

  // A lead with the key, after the check: the lead's way is the one that counts.
  const { key } = (await as.shane('GET', '/notify/inbound')).body;
  const lead = await fetch(`${base}/api/inbound/lead`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inbound-Key': key }, body: JSON.stringify({ company: 'Setup Wix Co' }),
  });
  assert.equal(lead.status, 201);
  const keyed = await itemOf('website');
  assert.equal(keyed.state, 'done');
  assert.equal(keyed.detail, 'The website’s form reaches the system');
});

test('the Worker’s checks say exactly the same', async () => {
  const worker = await import(path.join(__dirname, '../../worker/src/setup.js'));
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
  assert.deepEqual(worker.composeSetup(facts), composeSetup(facts));
  // A near miss is named, on both.
  const near = { ...facts, ads: { ...facts.ads, checks: { auto_tagging: true, actions: [{ key: 'customer_paid', name: 'AragoCor - Customer paid', found: false, ok: false, near: 'Aragocor - customer paid' }] } } };
  assert.deepEqual(worker.composeSetup(near), composeSetup(near));
  assert.match(composeSetup(near).items.find((i) => i.key === 'ads_actions').detail, /Google Ads has “Aragocor - customer paid” — make the two names match/);
  // The website: heard from by its check (Vercel-signed), by a lead, or not yet.
  const signed = { ...facts, inboundCheckedAt: '2031-06-04 07:00:00', inboundVia: 'vercel' };
  assert.deepEqual(worker.composeSetup(signed), composeSetup(signed));
  const site = composeSetup(signed).items.find((i) => i.key === 'website');
  assert.deepEqual([site.state, site.at, site.at_label], ['done', '2031-06-04 07:00:00', 'last heard from']);
  const checkedOnly = { ...facts, inboundLast: null, inboundCheckedAt: '2031-06-04 07:00:00', inboundVia: 'vercel' };
  assert.deepEqual(worker.composeSetup(checkedOnly), composeSetup(checkedOnly));
  const unheard = { ...facts, inboundLast: null, inboundCheckedAt: null, inboundVia: null };
  assert.deepEqual(worker.composeSetup(unheard), composeSetup(unheard));
  assert.equal(composeSetup(unheard).items.find((i) => i.key === 'website').state, 'todo');
  // Google Analytics through the Google script: done while it sends, a look once it goes quiet.
  const sqlAgo = (h) => new Date(Date.now() - h * 36e5).toISOString().slice(0, 19).replace('T', ' ');
  const script = { mode: 'script', account_email: null, script_account: 'shane@aragocorminerals.com', property_id: '555034543', configured: true };
  const fresh = { ...facts, ga: { ...script, last_run: { ok: 1, ran_at: sqlAgo(2), message: 'ok' } } };
  const quiet = { ...facts, ga: { ...script, last_run: { ok: 1, ran_at: sqlAgo(40), message: 'ok' } } };
  const unset = { ...facts, ga: { mode: null, account_email: null, script_account: null, property_id: '555034543', configured: false, last_run: null } };
  // The account it sent as, but no run of it here — as after restoring a backup.
  const unheardGa = { ...facts, ga: { ...script, last_run: null } };
  for (const f of [fresh, quiet, unset, unheardGa]) assert.deepEqual(worker.composeSetup(f), composeSetup(f));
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
