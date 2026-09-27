// Launch hardening, on the Express server (the Worker has the same checks in
// worker/test/smoke.mjs): the write guard, security headers, the sign-in
// back-off's username key, and formula-safe CSV exports.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-hardening-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app');

let base, server, andrewCookie, shaneCookie;

async function login(username, password = `${username}123`) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  return { status: res.status, cookie: String(res.headers.get('set-cookie')).split(';')[0] };
}

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  andrewCookie = (await login('andrew')).cookie;
  shaneCookie = (await login('shane')).cookie;
});
test.after(() => {
  server.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

const expense = { date: '2031-08-05', vendor: 'Crossing', category: 'Other Operating', amount: 10, purpose: 'x', site_code: 'CA-STK-01' };

test('writes come from the app itself, as JSON', async () => {
  const asForm = await fetch(`${base}/api/expenses`, {
    method: 'POST', headers: { Cookie: andrewCookie, 'Content-Type': 'text/plain' }, body: JSON.stringify(expense),
  });
  assert.equal(asForm.status, 415);
  // A button press with no body (here, submitting a draft) carries no type
  // and gets through.
  const draft = await fetch(`${base}/api/expenses`, {
    method: 'POST', headers: { Cookie: andrewCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...expense, draft: true }),
  }).then((r) => r.json());
  const bodyless = await fetch(`${base}/api/expenses/${draft.id}/submit`, {
    method: 'POST', headers: { Cookie: andrewCookie, 'Content-Length': '0' },
  });
  assert.equal(bodyless.status, 200);
  const crossSite = await fetch(`${base}/api/expenses`, {
    method: 'POST', headers: { Cookie: andrewCookie, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
    body: JSON.stringify(expense),
  });
  assert.equal(crossSite.status, 403);
  const own = await fetch(`${base}/api/expenses`, {
    method: 'POST', headers: { Cookie: andrewCookie, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
    body: JSON.stringify(expense),
  });
  assert.equal(own.status, 201);
  assert.equal(own.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(own.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(own.headers.get('cache-control'), 'no-store');
});

test('padding or capitals buy no fresh sign-in attempts', async () => {
  for (let i = 0; i < 8; i++) assert.equal((await login('nick', `guess-${i}`)).status, 401);
  for (const variant of [' nick', 'NICK\t']) {
    assert.equal((await login(variant, 'nick123')).status, 429, `"${variant}" is the same account`);
  }
});

test('an export opened in a spreadsheet runs no formula typed into an expense', async () => {
  const r = await fetch(`${base}/api/expenses`, {
    method: 'POST', headers: { Cookie: andrewCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...expense, date: '2031-08-06', vendor: '=HYPERLINK("https://evil.example","Refund")', amount: 12, purpose: '@SUM(A1)' }),
  });
  assert.equal(r.status, 201);
  const csv = await (await fetch(`${base}/api/backup/quickbooks/expenses.csv?month=2031-08`, { headers: { Cookie: shaneCookie } })).text();
  assert.ok(csv.includes(`"'=HYPERLINK(""https://evil.example"",""Refund"")"`), csv);
  assert.ok(csv.includes(",'@SUM(A1),"));
  const bank = await (await fetch(`${base}/api/backup/quickbooks/bank.csv?month=2031-08`, { headers: { Cookie: shaneCookie } })).text();
  assert.match(bank, /,-12\.00\r\n/, 'negative amounts stay numbers');
});
