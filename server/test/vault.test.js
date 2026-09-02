// The assets vault — bytes in object storage, index in the database.
//
// The Cloudflare deployment puts these in R2; here they go on the same
// persistent volume as the database. What the tests check is the split and the
// versioning, which is the same on both.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aragocor-vault-'));
process.env.DATA_DIR = DATA_DIR;
process.env.DB_PATH = path.join(DATA_DIR, 'aragocor.db');

const { app } = require('../src/app');
const { all, get } = require('../src/db');
const store = require('../src/vault-store');

let base, server, manager, staff;

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  const call = async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  call.cookie = cookie;
  return call;
}

// A file nobody would want inside a database row — the reason for the split.
const bigPdf = () => {
  const b = Buffer.alloc(400 * 1024, 0x41);
  b.write('%PDF-1.4');
  return b;
};

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  manager = await login('shane');
  staff = await login('andrew');
});
test.after(() => {
  server.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

// ---- the split --------------------------------------------------------------

test('the index carries no bytes', () => {
  const cols = all('SELECT name FROM pragma_table_info(?)', 'document_files').map((r) => r.name);
  assert.ok(!cols.includes('data'), 'no blob column');
  for (const c of ['r2_key', 'filename', 'content_type', 'size', 'uploaded_by', 'uploaded_at', 'version']) {
    assert.ok(cols.includes(c), `the index records ${c}`);
  }
});

test('an upload puts the bytes in the store and the record in the database', async () => {
  const bytes = bigPdf();
  const r = await manager('POST', '/documents/upload', {
    title: 'Capability deck 2026', filename: 'capability-deck-2026.pdf',
    file_base64: bytes.toString('base64'), file_format: 'pdf',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.file_size, bytes.length, '400 KB is unremarkable now the bytes leave the database');
  global.deckId = r.body.id;

  const idx = get('SELECT * FROM document_files WHERE document_id = ?', r.body.id);
  assert.equal(idx.version, 1);
  assert.equal(idx.filename, 'capability-deck-2026.pdf', 'the name it arrived with is kept');
  assert.notEqual(idx.r2_key, idx.filename, 'and is not the object key');
  assert.equal(idx.content_type, 'application/pdf');
  assert.equal(idx.size, bytes.length);
  assert.ok(idx.uploaded_by, 'the uploader is recorded');
  assert.ok(idx.uploaded_at);

  // The bytes are in the store, not the row.
  const obj = store.get(idx.r2_key);
  assert.ok(obj, 'the object exists');
  assert.ok(obj.bytes.equals(bytes));
});

test('the database file does not grow with the documents put in the vault', async () => {
  const before = fs.statSync(process.env.DB_PATH).size;
  for (let i = 0; i < 3; i++) {
    await manager('POST', '/documents/upload', {
      title: `Bulk upload ${i}`, filename: `bulk-${i}.pdf`,
      file_base64: bigPdf().toString('base64'), file_format: 'pdf',
    });
  }
  const after = fs.statSync(process.env.DB_PATH).size;
  // 1.2 MB of documents went in; the index rows are a few hundred bytes.
  assert.ok(after - before < 200 * 1024, `database grew ${after - before} bytes for 1.2 MB of documents`);
});

// ---- download ---------------------------------------------------------------

test('a download returns the bytes that went in, under the name they arrived with', async () => {
  const res = await fetch(`${base}/api/documents/${global.deckId}/file?download=1`, {
    headers: { Cookie: manager.cookie },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition'), /capability-deck-2026\.pdf/);
  const got = Buffer.from(await res.arrayBuffer());
  assert.ok(got.equals(bigPdf()));
});

test('a generated document downloads under its document number, not a key', async () => {
  const created = await manager('POST', '/documents', { doc_type: 'letter', title: 'Memo to file' });
  const pdf = Buffer.from('%PDF-1.4\nx\n%%EOF\n');
  await manager('POST', `/documents/${created.body.id}/issue`, { file_base64: pdf.toString('base64'), file_format: 'pdf' });
  const doc = await manager('GET', `/documents/${created.body.id}`);
  const res = await fetch(`${base}/api/documents/${created.body.id}/file?download=1`, { headers: { Cookie: manager.cookie } });
  assert.match(res.headers.get('content-disposition'), new RegExp(`${doc.body.doc_number}\\.pdf`));
});

// ---- versioning -------------------------------------------------------------

test('a new file against the same document is a new version', async () => {
  const v2 = Buffer.from('%PDF-1.4\nversion two\n%%EOF\n');
  const r = await manager('POST', `/documents/${global.deckId}/revise`, {
    file_base64: v2.toString('base64'), file_format: 'pdf',
    filename: 'capability-deck-2026-rev-b.pdf', note: 'Revision B — updated pricing',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const versions = await manager('GET', `/documents/${global.deckId}/files`);
  assert.equal(versions.status, 200);
  assert.equal(versions.body.length, 2);
  assert.equal(versions.body[0].version, 2, 'newest first');
  assert.equal(versions.body[0].note, 'Revision B — updated pricing');
  assert.equal(versions.body[0].filename, 'capability-deck-2026-rev-b.pdf');
  assert.ok(versions.body[0].uploaded_by_name, 'the list says who');
  assert.equal(versions.body[1].version, 1);
});

test('a superseded version keeps its own object and is still downloadable', async () => {
  const res = await fetch(`${base}/api/documents/${global.deckId}/file?version=1`, { headers: { Cookie: manager.cookie } });
  assert.equal(res.status, 200);
  const got = Buffer.from(await res.arrayBuffer());
  assert.ok(got.equals(bigPdf()), 'version 1 is what it always was');

  const current = await fetch(`${base}/api/documents/${global.deckId}/file`, { headers: { Cookie: manager.cookie } });
  const now = Buffer.from(await current.arrayBuffer());
  assert.ok(!now.equals(bigPdf()), 'and the current file is version 2');
});

test('versions never rewind, and two objects never share a key', () => {
  const rows = all('SELECT version, r2_key FROM document_files WHERE document_id = ?', global.deckId);
  assert.deepEqual(rows.map((r) => r.version).sort(), [1, 2]);
  assert.equal(new Set(rows.map((r) => r.r2_key)).size, 2, 'a superseded object is not overwritten');
});

test('asking for a version that was never held is a 404, not an empty file', async () => {
  const r = await manager('GET', `/documents/${global.deckId}/file?version=99`);
  assert.equal(r.status, 404);
  assert.match(r.body.error, /No version 99/);
});

test('an index row whose object has gone reports a miss rather than serving nothing', async () => {
  const row = get('SELECT r2_key FROM document_files WHERE document_id = ? AND version = 1', global.deckId);
  store.remove(row.r2_key);
  const res = await fetch(`${base}/api/documents/${global.deckId}/file?version=1`, { headers: { Cookie: manager.cookie } });
  assert.equal(res.status, 404, 'a missing object is an error, not a zero-byte download');
});

// ---- guards -----------------------------------------------------------------

test('an object key cannot escape the store', () => {
  assert.throws(() => store.put('../../escape.pdf', Buffer.from('x')), /outside the store/);
  assert.equal(store.get('../../../etc/passwd'), null);
});

test('the size limit is now a transport limit, not a database one', async () => {
  const tooBig = Buffer.alloc(26 * 1024 * 1024, 0x41);
  const r = await manager('POST', '/documents/upload', {
    title: 'Oversized', file_base64: tooBig.toString('base64'), file_format: 'pdf',
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /too large/);
  assert.match(r.body.error, /MB/, 'the limit is stated in MB now, not KB');
});

test('anyone may file into the vault; only a manager may reissue', async () => {
  const up = await staff('POST', '/documents/upload', {
    title: 'Staff filing', file_base64: Buffer.from('%PDF-1.4\n').toString('base64'), file_format: 'pdf',
  });
  assert.equal(up.status, 200);
  const r = await staff('POST', `/documents/${up.body.id}/revise`, {
    file_base64: Buffer.from('%PDF-1.4\n').toString('base64'), file_format: 'pdf',
  });
  assert.equal(r.status, 403);
});
