// Nightly backups on this server: a clean copy of the database every night,
// without the keys for outside services, kept a month — and each month's
// first for a year — listed for an admin to download.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-backups-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');
process.env.NOTIFY_NO_SWEEP = '1';

const { app } = require('../src/app');
const { run } = require('../src/db');
const backups = require('../src/backups');
const { today, addDays } = require('../src/validate');

let base, server;
async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: `${username}123` }),
  });
  return String(res.headers.get('set-cookie')).split(';')[0];
}

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('tonight’s copy: once a day, a real database, no keys in it', () => {
  run(`INSERT INTO connection_keys (name, value) VALUES ('resend_api_key', 're_secret')`);
  const file = backups.nightly();
  assert.ok(file && fs.existsSync(file));
  assert.equal(backups.nightly(), null, 'once a day');
  const copy = new DatabaseSync(file);
  assert.ok(copy.prepare('SELECT COUNT(*) AS c FROM users').get().c > 0, 'the data is in it');
  assert.equal(copy.prepare('SELECT COUNT(*) AS c FROM connection_keys').get().c, 0, 'the keys are not');
  copy.close();
});

test('kept a month, and each month’s first for a year', () => {
  const day = today();
  const dir = path.join(DATA_DIR, 'backups');
  const month = addDays(day, -70).slice(0, 7);
  const made = [`${month}-01`, `${month}-15`, `${addDays(day, -420).slice(0, 7)}-01`, addDays(day, -3)];
  for (const d of made) fs.writeFileSync(path.join(dir, `aragocor-${d}.db`), 'x');
  const gone = backups.prune(day);
  assert.deepEqual(gone.sort(), [`aragocor-${month}-15.db`, `aragocor-${made[2]}.db`].sort());
  const days = backups.listStored().map((b) => b.day);
  assert.ok(days.includes(`${month}-01`) && days.includes(addDays(day, -3)) && days.includes(day));
  assert.equal(days[0], day, 'newest first');
});

test('listed for an admin, each one downloadable, nothing else out of the folder', async () => {
  const admin = await login('admin');
  const shane = await login('shane');
  const list = await fetch(`${base}/api/backup/stored`, { headers: { Cookie: admin } });
  assert.equal(list.status, 200);
  const body = await list.json();
  assert.equal(body.kind, 'file');
  assert.deepEqual(body.keep, { days: 30, months: 12 });
  const latest = body.backups[0];
  assert.equal((await fetch(`${base}/api/backup/stored`, { headers: { Cookie: shane } })).status, 403);
  const file = await fetch(`${base}/api/backup/stored/${latest.day}/${latest.files[0].name}`, { headers: { Cookie: admin } });
  assert.equal(file.status, 200);
  assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await fetch(`${base}/api/backup/stored/${latest.day}/..%2Faragocor.db`, { headers: { Cookie: admin } })).status, 404);
});
