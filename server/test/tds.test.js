// Technical data sheets — numbering, technical review, and the format shared
// with the website resources library.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-tds-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app');
const { get } = require('../src/db');
const FORMAT = require('../src/tds-format.json');

let base, server, manager, admin, staff;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64');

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
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
}

const sheet = (over = {}) => ({
  formatVersion: 1,
  productName: 'Oolitic Aragonite — Bulk',
  gradeCode: 'ARG-B',
  analysis: {}, physical: {}, gradation: {},
  revision: { revision: 'A', date: '2026-09-02' },
  ...over,
});

async function issuedSheet(title = 'Oolitic Aragonite — Bulk') {
  const created = await manager('POST', '/documents', {
    doc_type: 'tds', title: `${title} — technical data sheet`, payload: sheet(),
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  await manager('POST', `/documents/${created.body.id}/submit`);
  await admin('POST', `/documents/${created.body.id}/approve`, {});
  const issued = await manager('POST', `/documents/${created.body.id}/issue`, { file_base64: PDF, file_format: 'pdf' });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  return issued.body;
}

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  manager = await login('shane');
  admin = await login('donald');
  staff = await login('andrew');
});
test.after(() => {
  server.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

// ---- numbering --------------------------------------------------------------

test('a sheet keeps the existing TDS-OA-NNN scheme, with no year', async () => {
  // Spec §3.1 lists TDS-OA-001 as an existing scheme to keep. The generic
  // helper in numbering.ts would have produced TDS-OA-2026-0001.
  const first = await issuedSheet();
  assert.equal(first.doc_number, 'TDS-OA-001');
  const second = await issuedSheet('Aragonite — Fines');
  assert.equal(second.doc_number, 'TDS-OA-002');
  assert.doesNotMatch(first.doc_number, /\d{4}-\d{4}/, 'no year in a sheet number');
});

test('sheet numbering does not restart with the year', () => {
  // Other types key their sequence by year; a sheet is a long-lived reference
  // document, so its run is continuous and stored against year 0.
  const rows = require('../src/db').all(`SELECT year, next_seq FROM doc_sequences WHERE doc_type = 'tds'`);
  assert.equal(rows.length, 1, 'one continuous run, not one per year');
  assert.equal(rows[0].year, 0);
  assert.equal(rows[0].next_seq, 3);
});

test('a reviewed sheet takes its number before its file is drawn, and keeps it', async () => {
  const created = await manager('POST', '/documents', {
    doc_type: 'tds', title: 'Aragonite — Numbered first — technical data sheet', payload: sheet(),
  });
  await manager('POST', `/documents/${created.body.id}/submit`);
  await admin('POST', `/documents/${created.body.id}/approve`, {});
  const numbered = await manager('POST', `/documents/${created.body.id}/number`);
  assert.equal(numbered.status, 200, JSON.stringify(numbered.body));
  assert.match(numbered.body.doc_number, /^TDS-OA-\d{3}$/, 'the sheet format, not the yearly one');
  const issued = await manager('POST', `/documents/${created.body.id}/issue`, { file_base64: PDF, file_format: 'pdf' });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.body.doc_number, numbered.body.doc_number);
});

// ---- technical review -------------------------------------------------------

test('a sheet cannot be issued without a technical review', async () => {
  const created = await manager('POST', '/documents', {
    doc_type: 'tds', title: 'Unreviewed sheet', payload: sheet(),
  });
  // It commits to no money, so the amount tier would ask for nobody — but a
  // sheet carries lab claims, so it floors at one reviewer (spec §7).
  assert.equal(created.body.requirement.count, 1);
  const r = await manager('POST', `/documents/${created.body.id}/issue`, { file_base64: PDF, file_format: 'pdf' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /needs 1 approval/);
});

test('the author cannot review their own sheet', async () => {
  const created = await manager('POST', '/documents', {
    doc_type: 'tds', title: 'Self-review attempt', payload: sheet(),
  });
  await manager('POST', `/documents/${created.body.id}/submit`);
  const r = await manager('POST', `/documents/${created.body.id}/approve`, {});
  assert.equal(r.status, 409);
});

// ---- the sheet's content ----------------------------------------------------

test('the sheet keeps its values on the document, like a quote', async () => {
  const withValues = await manager('POST', '/documents', {
    doc_type: 'tds', title: 'Sheet with results',
    payload: sheet({ analysis: { caco3: '96.2', moisture: '0.4' }, physical: { hardness: '3.5–4' } }),
  });
  assert.equal(withValues.body.payload.analysis.caco3, '96.2');
  assert.equal(withValues.body.payload.physical.hardness, '3.5–4');
  assert.equal(withValues.body.payload.formatVersion, 1, 'the sheet records the format it was written to');
});

test('a sheet is revised under the same number, never renumbered', async () => {
  const s = await issuedSheet('Aragonite — Super Sacks');
  const revised = await manager('POST', `/documents/${s.id}/revise`, {
    file_base64: PDF, file_format: 'pdf', note: 'Revision B — added gradation',
  });
  assert.equal(revised.status, 200);
  assert.equal(revised.body.doc_number, s.doc_number, 'the number a customer cites does not move');
  assert.equal(revised.body.revisions.length, 1);
});

// ---- the format shared with the website -------------------------------------

test('the format is served so the website can build from the same definition', async () => {
  const r = await manager('GET', '/documents/tds-format');
  assert.equal(r.status, 200);
  assert.equal(r.body.version, FORMAT.version);
  assert.deepEqual(r.body.sections.map((s) => s.key), FORMAT.sections.map((s) => s.key));
});

test('the format defines the claim but carries no measured values', async () => {
  const { body } = await manager('GET', '/documents/tds-format');
  const analysis = body.sections.find((s) => s.key === 'analysis');
  assert.ok(analysis.rows.length >= 5);
  for (const row of analysis.rows) {
    assert.ok(row.label, 'every row is named');
    assert.ok(row.method, 'and says how it is measured');
    // A format that shipped a value would be a lab claim nobody made.
    assert.ok(!('value' in row), `the format must not carry a value: ${row.key}`);
  }
  assert.equal(body.notEstablished, 'Not established');
});

test('the served format matches the artifact the renderer reads', async () => {
  // If these drift, a sheet on the website and one attached to a quote stop
  // being the same document (spec §5).
  const { body } = await manager('GET', '/documents/tds-format');
  assert.deepEqual(body.sections, FORMAT.sections);
  assert.deepEqual(body.complianceLabels, FORMAT.complianceLabels);
});

test('formulae avoid characters the PDF base fonts cannot encode', async () => {
  const { body } = await manager('GET', '/documents/tds-format');
  const labels = body.sections.flatMap((s) => (s.rows || []).map((r) => r.label));
  // WinAnsi has no U+2080-2089; a subscript would reach a customer as "CaCO?".
  const subscripts = /[₀-₉]/;
  for (const l of labels) assert.ok(!subscripts.test(l), `unencodable subscript in: ${l}`);
  assert.ok(labels.some((l) => l.includes('CaCO3')), 'formulae are written in ASCII');
});

// ---- permissions ------------------------------------------------------------

test('staff may draft a sheet but not review it', async () => {
  const drafted = await staff('POST', '/documents', {
    doc_type: 'tds', title: 'Staff-drafted sheet', payload: sheet(),
  });
  assert.equal(drafted.status, 200);
  await staff('POST', `/documents/${drafted.body.id}/submit`);
  assert.equal((await staff('POST', `/documents/${drafted.body.id}/approve`, {})).status, 403);
});
