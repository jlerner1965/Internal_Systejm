// The asset locker — the domains AragoCor owns, and links to where things live.
//
// What matters: a domain pasted two ways is one domain, the renewal warning
// reads the dates correctly on both sides of every edge, and nothing that
// would run as script (or carry a password) gets stored as a link.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-locker-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');

const { app } = require('../src/app');
const { today, addDays } = require('../src/validate');

let base, server, shane, nick, andrew;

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

// Dates relative to today in California, the date the renewal status counts from.
const inDays = (n) => addDays(today(), n);

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  shane = await login('shane'); // manager
  nick = await login('nick'); // manager
  andrew = await login('andrew'); // staff
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

// ---- who may do what ----------------------------------------------------------

test('anyone may look; domains are a manager\'s to change, links and files anyone\'s to add', async () => {
  assert.equal((await andrew('GET', '/locker/domains')).status, 200);
  assert.equal((await andrew('GET', '/locker/links')).status, 200);
  assert.equal((await andrew('GET', '/locker/files')).status, 200);
  assert.equal((await andrew('POST', '/locker/domains', { domain: 'staff-try.com' })).status, 403);
  const mine = await andrew('POST', '/locker/links', { title: 'Mine', url: 'https://example.com', category: 'Sales' });
  assert.equal(mine.status, 201, JSON.stringify(mine.body));
  assert.equal((await andrew('DELETE', `/locker/links/${mine.body.id}`)).status, 403, 'deleting is a manager\'s');
  assert.equal((await shane('DELETE', `/locker/links/${mine.body.id}`)).status, 200);
});

// ---- domains ------------------------------------------------------------------

test('a pasted address is reduced to the domain it names, and a repeat is caught', async () => {
  const r = await shane('POST', '/locker/domains', {
    domain: 'https://www.AragoCorMinerals.com/about?ref=site', registrar: 'GoDaddy',
    expires_on: inDays(200), auto_renew: true, purpose: 'Website and email',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.domain, 'aragocorminerals.com');
  assert.equal(r.body.auto_renew, 1);

  for (const again of ['aragocorminerals.com', 'ARAGOCORMINERALS.COM.', 'http://aragocorminerals.com:8080/']) {
    const dup = await shane('POST', '/locker/domains', { domain: again });
    assert.equal(dup.status, 409, `${again} is the same domain`);
    assert.equal(dup.body.error, 'That domain is already listed');
  }
});

test('www. is dropped only when a registrable name remains', async () => {
  const r = await shane('POST', '/locker/domains', { domain: 'www.com' });
  assert.equal(r.status, 201);
  assert.equal(r.body.domain, 'www.com', 'www.com is a domain in its own right');
  const sub = await shane('POST', '/locker/domains', { domain: 'shop.aragocorminerals.com' });
  assert.equal(sub.body.domain, 'shop.aragocorminerals.com', 'other subdomains are kept as entered');
});

test('what is not a domain name is refused', async () => {
  for (const notOne of [
    'localhost', 'aragocor', 'bad_name.com', '-bad.com', 'bad-.com', 'a..com',
    'aragocor.c', '192.168.1.1', 'me@aragocor.com', 'aragocor.com evil.com', 'javascript:alert(1)',
  ]) {
    const r = await shane('POST', '/locker/domains', { domain: notOne });
    assert.equal(r.status, 400, `${notOne} should be refused`);
  }
  assert.equal((await shane('POST', '/locker/domains', {})).body.error, 'Domain is required');
});

test('an expiry date has to be a date', async () => {
  const r = await shane('POST', '/locker/domains', { domain: 'dates.example', expires_on: '27/09/2026' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /YYYY-MM-DD/);
});

test('the renewal warning reads the expiry date and auto-renew, edge by edge', async () => {
  const cases = [
    ['lapsed.example', -3, false, 'expired'],
    ['charged.example', -3, true, 'check'], // past its date though set to auto-renew
    ['today.example', 0, false, 'due'], // expires today: not yet expired
    ['soon.example', 10, false, 'due'],
    ['edge.example', 30, false, 'due'], // the window's last day
    ['clear.example', 31, false, 'ok'],
    ['autosoon.example', 10, true, 'ok'], // will renew by itself
    ['unchecked.example', null, false, 'unknown'],
  ];
  for (const [domain, days, autoRenew] of cases) {
    const r = await shane('POST', '/locker/domains', {
      domain, auto_renew: autoRenew, expires_on: days === null ? '' : inDays(days),
    });
    assert.equal(r.status, 201, `${domain}: ${JSON.stringify(r.body)}`);
  }
  const list = (await andrew('GET', '/locker/domains')).body;
  for (const [domain, days, , renewal] of cases) {
    const row = list.find((d) => d.domain === domain);
    assert.equal(row.renewal, renewal, `${domain} is ${renewal}`);
    assert.equal(row.days_left, days, `${domain} days left`);
  }
});

test('the locker records who last changed a domain, and when', async () => {
  const made = await shane('POST', '/locker/domains', { domain: 'aragocor.com', registrar: 'Namecheap' });
  let row = (await andrew('GET', '/locker/domains')).body.find((d) => d.id === made.body.id);
  assert.equal(row.updated_by_name, 'Shane (Site Lead — Stockton)');

  const edited = await nick('PUT', `/locker/domains/${made.body.id}`, {
    domain: 'aragocor.com', registrar: 'Cloudflare', expires_on: inDays(400), auto_renew: true,
    managed_by: 'Nick',
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  row = (await andrew('GET', '/locker/domains')).body.find((d) => d.id === made.body.id);
  assert.equal(row.registrar, 'Cloudflare');
  assert.equal(row.updated_by_name, 'Nick (Finance)');
  assert.match(row.updated_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, 'same shape datetime(now) writes');
});

test('renaming a domain onto one already held is a conflict, not an overwrite', async () => {
  const other = await shane('POST', '/locker/domains', { domain: 'aragocor.net' });
  const r = await shane('PUT', `/locker/domains/${other.body.id}`, { domain: 'www.aragocor.com' });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'That domain is already listed');
});

// ---- links ----------------------------------------------------------------------

test('a link that would run as script is refused, however it is spelled', async () => {
  for (const url of [
    'javascript:alert(document.cookie)',
    'JavaScript:alert(1)',
    '  javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///C:/audits/2025',
    'mailto:audit@example.com',
    'ftp://files.example.com/rfps',
  ]) {
    const r = await shane('POST', '/locker/links', { title: 'Evil', url, category: 'Sales' });
    assert.equal(r.status, 400, `${url} should be refused`);
    assert.equal(r.body.error, 'Link must be a web address, starting https://');
  }
});

test('a login inside a link is refused — the locker never stores passwords', async () => {
  const r = await shane('POST', '/locker/links', {
    title: 'RFP tracker', url: 'https://andrew:hunter2@tracker.example.com/', category: 'Sales & bids',
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /passwords are never stored/);
});

test('an address pasted without a scheme is taken as https', async () => {
  const r = await shane('POST', '/locker/links', {
    title: 'RFP tracker', url: 'docs.google.com/spreadsheets/d/abc123/edit',
    category: '  Sales   &  bids ', owner: 'Andrew', notes: 'One row per bid; ask Andrew for edit access.',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.url, 'https://docs.google.com/spreadsheets/d/abc123/edit');
  assert.equal(r.body.category, 'Sales & bids', 'stray spaces do not start a new category');
  assert.equal(r.body.owner, 'Andrew');
  global.rfpId = r.body.id;
});

test('a link needs a title, an address and a category', async () => {
  const ok = { title: 'Audit history', url: 'https://drive.example.com/audits', category: 'Finance & audit' };
  assert.equal((await shane('POST', '/locker/links', { ...ok, title: ' ' })).body.error, 'Title is required');
  assert.equal((await shane('POST', '/locker/links', { ...ok, url: '' })).body.error, 'Link is required');
  assert.equal((await shane('POST', '/locker/links', { ...ok, category: '' })).body.error, 'Category is required');
  assert.equal((await shane('POST', '/locker/links', ok)).status, 201);
});

test('links list by category then title, whatever case they were typed in', async () => {
  await shane('POST', '/locker/links', { title: 'bid calendar', url: 'https://cal.example.com', category: 'sales & bids' });
  const list = (await andrew('GET', '/locker/links')).body;
  assert.deepEqual(
    list.map((l) => [l.category, l.title]),
    [['Finance & audit', 'Audit history'], ['sales & bids', 'bid calendar'], ['Sales & bids', 'RFP tracker']]
  );
  assert.equal(list.find((l) => l.title === 'RFP tracker').updated_by_name, 'Shane (Site Lead — Stockton)');
});

test('anyone edits a link; only a manager removes one', async () => {
  const change = { title: 'RFP tracker (2027)', url: 'https://docs.google.com/spreadsheets/d/xyz', category: 'Sales & bids' };
  assert.equal((await andrew('DELETE', `/locker/links/${global.rfpId}`)).status, 403);

  const edited = await andrew('PUT', `/locker/links/${global.rfpId}`, change);
  assert.equal(edited.status, 200);
  assert.equal(edited.body.title, 'RFP tracker (2027)');
  assert.equal(edited.body.owner, null, 'an edit replaces the whole record, blanks included');

  assert.equal((await nick('DELETE', `/locker/links/${global.rfpId}`)).status, 200);
  assert.equal((await nick('DELETE', `/locker/links/${global.rfpId}`)).status, 404);
  const list = (await andrew('GET', '/locker/links')).body;
  assert.ok(!list.some((l) => l.id === global.rfpId));
});

// ---- files --------------------------------------------------------------------
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n%fake\n');

test('a file goes on a shelf: through the vault, found by shelf and name, open from Documents too', async () => {
  assert.equal((await andrew('POST', '/locker/files', { title: 'Logo', shelf: 'Brand' })).status, 400, 'a file is needed');
  assert.equal((await andrew('POST', '/locker/files', { title: '', shelf: 'Brand', file_base64: PNG.toString('base64'), file_format: 'png' })).status, 400);
  assert.equal((await andrew('POST', '/locker/files', { title: 'Logo', shelf: 'Brand', file_base64: PNG.toString('base64'), file_format: 'exe' })).status, 400, 'only what the vault takes');
  const logo = await andrew('POST', '/locker/files', {
    title: 'Logo — dark', shelf: ' Brand ', owner: 'Andrew', tags: 'logo, dark', notes: 'Use on light backgrounds',
    file_base64: PNG.toString('base64'), file_format: 'png', filename: 'aragocor-dark.png',
  });
  assert.equal(logo.status, 201, JSON.stringify(logo.body));
  assert.equal(logo.body.shelf, 'Brand');
  assert.equal(logo.body.file_format, 'png');
  assert.equal(logo.body.file_size, PNG.length);
  assert.match(logo.body.updated_by_name, /^Andrew/);
  global.logoId = logo.body.id;
  global.logoDoc = logo.body.document_id;

  const raw = await fetch(`${base}/api/documents/${logo.body.document_id}/file`, { headers: { Cookie: (await cookieFor('andrew')) } });
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get('content-type'), 'image/png');
  assert.match(raw.headers.get('content-disposition'), /aragocor-dark\.png/);
  const inRegister = (await andrew('GET', '/documents?type=uploaded')).body.find((d) => d.id === logo.body.document_id);
  assert.equal(inRegister.title, 'Logo — dark', 'the vault row carries the same name');
});

test('editing a file keeps its bytes unless a new file is given, which becomes a new version', async () => {
  const renamed = await andrew('PUT', `/locker/files/${global.logoId}`, { title: 'Logo — dark, PNG', shelf: 'Brand', owner: 'Andrew' });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.file_size, PNG.length, 'same bytes');
  assert.equal(renamed.body.tags, null, 'an edit replaces the whole record');
  assert.equal((await andrew('GET', `/documents/${global.logoDoc}`)).body.title, 'Logo — dark, PNG');

  const replaced = await andrew('PUT', `/locker/files/${global.logoId}`, {
    title: 'Logo — dark, PDF', shelf: 'Brand', file_base64: PDF.toString('base64'), file_format: 'pdf', filename: 'logo.pdf',
  });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
  assert.equal(replaced.body.file_format, 'png', 'the document keeps its format field; the file itself is the new version');
  assert.equal(replaced.body.file_size, PDF.length);
  const versions = (await andrew('GET', `/documents/${global.logoDoc}`)).body.revisions || [];
  assert.ok(versions.length >= 1, 'the old file is still a version in the vault');
});

test('removing a file from a shelf leaves it in Documents; only a manager removes', async () => {
  assert.equal((await andrew('DELETE', `/locker/files/${global.logoId}`)).status, 403);
  assert.equal((await shane('DELETE', `/locker/files/${global.logoId}`)).status, 200);
  assert.equal((await shane('DELETE', `/locker/files/${global.logoId}`)).status, 404);
  assert.ok(!(await andrew('GET', '/locker/files')).body.some((f) => f.id === global.logoId));
  assert.equal((await andrew('GET', `/documents/${global.logoDoc}`)).status, 200, 'the vault still has it');
});

async function cookieFor(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  return String(res.headers.get('set-cookie')).split(';')[0];
}
