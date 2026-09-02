// Task 2 — the Brand screen's API. The rule that matters: a change writes a NEW
// version and flips is_active; it is never an UPDATE in place, because
// documents point at the version they were generated under.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-brand-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app');
const { get, all } = require('../src/db');

let base, server, admin, manager, staff;

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  return async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
}

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await login('donald');
  manager = await login('shane');
  staff = await login('andrew');
});
test.after(() => {
  server.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

// ---- reading ----------------------------------------------------------------

test('everyone can see the brand — it is what their documents will look like', async () => {
  for (const [who, call] of [['staff', staff], ['manager', manager], ['admin', admin]]) {
    const r = await call('GET', '/brand');
    assert.equal(r.status, 200, who);
    assert.equal(r.body.active.version, 1);
    assert.equal(r.body.active.colors.ink, '#0E3540');
  }
});

test('the payload carries what the screen has to display', async () => {
  const { body } = await admin('GET', '/brand');
  // Spec §2: swatches, type roles, logo variants with the cap, company block,
  // both footer variants.
  assert.equal(Object.keys(body.active.colors).length, 9);
  assert.deepEqual(Object.keys(body.active.type).sort(), ['body', 'data', 'eyebrow', 'heading']);
  assert.equal(body.active.logo.maxWidthIn, 1.2);
  assert.equal(body.active.logo.requiresDarkGround, true);
  assert.ok(body.active.company.legalName);
  assert.ok(body.active.legalFooter);
  assert.ok(body.active.legalFooterInternal);
  assert.equal(body.versions.length, 1);
  assert.equal(body.versions[0].is_active, 1);
});

// ---- permissions ------------------------------------------------------------

test('only the top approval tier may edit the brand', async () => {
  assert.equal((await staff('POST', '/brand', { legalFooter: 'x' })).status, 403);
  assert.equal((await manager('POST', '/brand', { legalFooter: 'x' })).status, 403,
    'a manager approves expenses but does not set the brand (spec §7)');
  assert.equal(all('SELECT version FROM brand_config').length, 1, 'nothing was written');
});

// ---- versioning -------------------------------------------------------------

test('a save writes a new version and flips is_active — never an update in place', async () => {
  const before = get('SELECT colors_json FROM brand_config WHERE version = 1').colors_json;

  const r = await admin('POST', '/brand', { legalFooter: 'AragoCor Minerals LLC · Stockton, CA' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.version, 2);
  assert.equal(r.body.legalFooter, 'AragoCor Minerals LLC · Stockton, CA');

  const rows = all('SELECT version, is_active FROM brand_config ORDER BY version');
  assert.deepEqual(rows.map((x) => x.version), [1, 2]);
  assert.deepEqual(rows.map((x) => x.is_active), [0, 1]);
  assert.equal(get('SELECT colors_json FROM brand_config WHERE version = 1').colors_json, before,
    'version 1 is untouched');
});

test('a partial save keeps everything it did not mention', async () => {
  const r = await admin('POST', '/brand', { colors: { aqua: '#1B8A9C' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.version, 3);
  assert.equal(r.body.colors.aqua, '#1B8A9C');
  assert.equal(r.body.colors.ink, '#0E3540', 'untouched tokens carry forward');
  assert.equal(r.body.legalFooter, 'AragoCor Minerals LLC · Stockton, CA',
    'the change from the previous version carries forward too');
  assert.equal(r.body.company.legalName, 'AragoCor Minerals LLC');
});

test('exactly one version is ever active', async () => {
  assert.equal(get('SELECT COUNT(*) AS c FROM brand_config WHERE is_active = 1').c, 1);
});

test('documents keep the letterhead of their own version', async () => {
  const created = await admin('POST', '/documents', {
    doc_type: 'letter', title: 'Pinned to v3',
  });
  assert.equal(created.body.brand_version, 3, 'it pins whatever is active now');

  await admin('POST', '/brand', { colors: { aqua: '#FF0000' } });
  const still = await admin('GET', `/documents/${created.body.id}`);
  assert.equal(still.body.brand_version, 3, 'the pin does not move when the brand changes');

  const pinned = await admin('GET', '/documents/brand?version=3');
  assert.equal(pinned.body.colors.aqua, '#1B8A9C', 'v3 still renders v3 colors');
  const active = await admin('GET', '/documents/brand');
  assert.equal(active.body.colors.aqua, '#FF0000');
});

// ---- validation -------------------------------------------------------------

test('a colour that is not a hex value is refused', async () => {
  const r = await admin('POST', '/brand', { colors: { ink: 'navy' } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /6-digit hex/);
});

test('an unknown token is refused rather than silently stored', async () => {
  const r = await admin('POST', '/brand', { colors: { fuchsia: '#FF00FF' } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /not a brand color token/);
});

test('the legal name and footer cannot be emptied — they go on every document', async () => {
  assert.equal((await admin('POST', '/brand', { company: { legalName: '  ' } })).status, 400);
  assert.equal((await admin('POST', '/brand', { legalFooter: '' })).status, 400);
});

test('page geometry and the logo cap are not editable from here', async () => {
  const geometry = await admin('POST', '/brand', { page: { marginLeftPt: 10 } });
  assert.equal(geometry.status, 400);
  assert.match(geometry.body.error, /not editable from the Brand screen/);
  // The cap is a property of the asset (spec §2.3), not a field.
  const { body } = await admin('GET', '/brand');
  assert.equal(body.active.logo.maxWidthIn, 1.2);
  assert.equal(body.active.page.marginLeftPt, 54);
});

test('an empty change is refused', async () => {
  assert.equal((await admin('POST', '/brand', {})).status, 400);
});

// ---- history ----------------------------------------------------------------

test('the history shows who changed what, and what is pinned to each version', async () => {
  const { body } = await admin('GET', '/brand');
  assert.ok(body.versions.length >= 4);
  const v3 = body.versions.find((v) => v.version === 3);
  assert.equal(v3.documents, 1, 'the letter pinned to v3 is counted');
  assert.ok(body.versions.find((v) => v.version === 2).updated_by_name, 'the editor is recorded');
});

test('restoring an old version moves forward rather than rewriting history', async () => {
  const before = all('SELECT version FROM brand_config').length;
  const r = await admin('POST', '/brand/versions/1/restore');
  assert.equal(r.status, 200);
  assert.equal(r.body.version, before + 1, 'a restore is a new version, not a flag flip');
  assert.equal(r.body.colors.aqua, '#42A7B9', 'it carries version 1 values');
  assert.equal(r.body.legalFooter, require('../src/brand').DEFAULTS.legalFooter);
  assert.equal(get('SELECT is_active FROM brand_config WHERE version = 1').is_active, 0,
    'version 1 itself stays inactive — the restore is its own row');
});

test('restoring a version that does not exist is a 404', async () => {
  assert.equal((await admin('POST', '/brand/versions/999/restore')).status, 404);
});
