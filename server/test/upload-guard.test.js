// Attachments and sample documents stay in the database — they are small
// evidence sitting next to the record they support, inside the same
// point-in-time recovery (policy §5). Generated documents and vault files moved
// to object storage; these did not.
//
// Staying in a database row is what makes the cap necessary, so these tests are
// about the cap holding: on both parent types, on both backends' shared rules,
// and in agreement with the compressor the browser runs before upload.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-upload-guard-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app');
const { get } = require('../src/db');

const CAP = 800 * 1024;
let base, server, manager;

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  return async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
}

const pdfOf = (bytes) => {
  const b = Buffer.alloc(bytes, 0x41);
  b.write('%PDF-1.4');
  return b.toString('base64');
};

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  manager = await login('shane');
});
test.after(() => {
  server.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

// ---- these records stay in the database -------------------------------------

test('attachments and sample documents are still stored in the database', () => {
  for (const t of ['attachments', 'sample_documents']) {
    const cols = require('../src/db').all('SELECT name FROM pragma_table_info(?)', t).map((r) => r.name);
    assert.ok(cols.includes('data'), `${t} still holds its bytes`);
  }
  // ...unlike the vault index, which points at object storage.
  const vault = require('../src/db').all('SELECT name FROM pragma_table_info(?)', 'document_files').map((r) => r.name);
  assert.ok(!vault.includes('data'));
  assert.ok(vault.includes('r2_key'));
});

// ---- the guard --------------------------------------------------------------

test('an attachment over 800 KB is refused, and the error says why and what to do', async () => {
  const expense = (await manager('GET', '/expenses')).body[0];
  const r = await manager('POST', `/attachments/expense/${expense.id}`, {
    filename: 'huge-scan.pdf', mime: 'application/pdf', data_base64: pdfOf(CAP + 1024),
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /too large/i);
  assert.match(r.body.error, /801 KB/, 'it says how big the file actually was');
  assert.match(r.body.error, /limit is 800 KB/, 'and what the limit is');
  assert.match(r.body.error, /photograph the pages/i, 'and what to do about a large PDF');
});

test('an attachment just under the cap is accepted', async () => {
  const expense = (await manager('GET', '/expenses')).body[0];
  const r = await manager('POST', `/attachments/expense/${expense.id}`, {
    filename: 'receipt.pdf', mime: 'application/pdf', data_base64: pdfOf(CAP - 4096),
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.size <= CAP);
});

test('the cap applies to invoice attachments too, not just expenses', async () => {
  const invoice = (await manager('GET', '/invoices')).body[0];
  const r = await manager('POST', `/attachments/invoice/${invoice.id}`, {
    filename: 'huge.pdf', mime: 'application/pdf', data_base64: pdfOf(CAP + 1024),
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /too large/i);
});

test('a sample document over 800 KB is refused the same way', async () => {
  const sample = (await manager('GET', '/samples')).body[0];
  const r = await manager('POST', `/samples/${sample.id}/documents`, {
    doc_type: 'coa', filename: 'coa.pdf', mime: 'application/pdf', data_base64: pdfOf(CAP + 1024),
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /too large/i);
  assert.match(r.body.error, /limit is 800 KB/);
});

test('a sample COA just under the cap is accepted', async () => {
  const sample = (await manager('GET', '/samples')).body[0];
  const r = await manager('POST', `/samples/${sample.id}/documents`, {
    doc_type: 'coa', filename: 'coa.pdf', mime: 'application/pdf', data_base64: pdfOf(CAP - 4096),
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});

test('only photos and PDFs are accepted at all', async () => {
  const expense = (await manager('GET', '/expenses')).body[0];
  const r = await manager('POST', `/attachments/expense/${expense.id}`, {
    filename: 'macro.xlsm', mime: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    data_base64: pdfOf(1024),
  });
  assert.equal(r.status, 400);
});

// ---- the compressor and the guard must agree --------------------------------

test('the browser compressor targets exactly the limit the server enforces', () => {
  // If these drift, the compressor aims at a size the server refuses and a
  // phone photo simply will not upload, with no obvious reason why.
  const src = fs.readFileSync(
    path.join(__dirname, '..', '..', 'client', 'src', 'components', 'Attachments.jsx'), 'utf8'
  );
  const m = /export const MAX_BYTES = ([^;]+);/.exec(src);
  assert.ok(m, 'the client declares a cap');
  // eslint-disable-next-line no-eval
  assert.equal(eval(m[1]), CAP, `client cap ${m[1]} does not match the server's ${CAP}`);
});

test('both backends enforce the same cap', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
  const caps = [
    /const MAX_BYTES = ([^;]+);/.exec(read('server/src/routes/attachments.js'))[1],
    /export const MAX_BYTES = ([^;]+);/.exec(read('worker/src/routes/attachments.js'))[1],
    /const DOC_MAX_BYTES = ([^;]+);/.exec(read('server/src/routes/samples.js'))[1],
    /const DOC_MAX_BYTES = ([^;]+);/.exec(read('worker/src/routes/samples.js'))[1],
  ];
  // eslint-disable-next-line no-eval
  for (const c of caps) assert.equal(eval(c), CAP, `a route enforces ${c}, not ${CAP}`);
});

test('the vault is deliberately not held to this cap', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'documents.js'), 'utf8');
  const m = /const MAX_BYTES = ([^;]+);/.exec(src);
  // eslint-disable-next-line no-eval
  assert.ok(eval(m[1]) > CAP, 'vault files go to object storage and are not capped by a database row');
});
