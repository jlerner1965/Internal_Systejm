// Documents module — brand config seed, the loader's merge and fallback, and
// the guarantees the register depends on. Runs against a scratch database.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-documents-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { db, get, all, run } = require('../src/db');
const { ensureSchema, primeDocSequences } = require('../src/schema');
const { loadActiveBrand, loadBrandVersion, DEFAULTS } = require('../src/brand');

ensureSchema(db);

// The scratch database is schema-only — no seed runs here — so the register
// tests need someone to own the rows they create.
run(`INSERT INTO users (username, password_hash, full_name, role)
     VALUES ('doctest', 'x', 'Document Tester', 'manager')`);
const USER_ID = get(`SELECT id FROM users WHERE username = 'doctest'`).id;

test.after(() => {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

// ---- brand seed -------------------------------------------------------------

test('seeds exactly one active brand_config, version 1', () => {
  const rows = all('SELECT version, is_active FROM brand_config');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].version, 1);
  assert.equal(rows[0].is_active, 1);
});

test('the seeded row carries the values from brand.config.ts, not a transcription', () => {
  const row = get('SELECT * FROM brand_config WHERE is_active = 1');
  assert.deepEqual(JSON.parse(row.colors_json), DEFAULTS.colors);
  assert.deepEqual(JSON.parse(row.company_json), DEFAULTS.company);
  assert.deepEqual(JSON.parse(row.type_json), DEFAULTS.type);
  assert.equal(row.legal_footer_text, DEFAULTS.legalFooter);
  assert.equal(row.legal_footer_internal, DEFAULTS.legalFooterInternal);
  assert.equal(row.logo_full_url, DEFAULTS.logo.full);
});

test('re-running ensureSchema does not add a second brand version', () => {
  ensureSchema(db);
  assert.equal(get('SELECT COUNT(*) AS c FROM brand_config').c, 1);
});

test('the database refuses two active brand versions', () => {
  run(`INSERT INTO brand_config (version, effective_from, is_active, colors_json, type_json, company_json, legal_footer_text)
       VALUES (99, '2027-01-01', 0, '{}', '{}', '{}', 'x')`);
  assert.throws(() => run('UPDATE brand_config SET is_active = 1 WHERE version = 99'), /UNIQUE/);
  run('DELETE FROM brand_config WHERE version = 99');
});

// ---- the loader -------------------------------------------------------------

test('loads the active row, and reports that it came from the database', () => {
  const b = loadActiveBrand();
  assert.equal(b.source, 'db');
  assert.equal(b.version, 1);
  assert.equal(b.colors.ink, '#0E3540');
  assert.equal(b.company.legalName, 'AragoCor Minerals LLC');
});

test('page geometry and the logo size cap stay with the code, not the row', () => {
  const b = loadActiveBrand();
  // Spec §2.3: the raster stair-steps past 1.2in. That cap is not a field
  // someone can raise from the Brand screen.
  assert.equal(b.logo.maxWidthIn, 1.2);
  assert.equal(b.logo.requiresDarkGround, true);
  assert.equal(b.page.headerBandPt, 79);
  assert.equal(b.page.marginLeftPt, 54);
});

test('a partial row merges over the defaults instead of blanking them', () => {
  run(`INSERT INTO brand_config (version, effective_from, is_active, colors_json, type_json, company_json, legal_footer_text)
       VALUES (2, '2027-03-01', 0, '{"aqua":"#123456"}', '{}', '{}', 'Version two footer')`);
  run('UPDATE brand_config SET is_active = 0 WHERE version = 1');
  run('UPDATE brand_config SET is_active = 1 WHERE version = 2');

  const b = loadActiveBrand();
  assert.equal(b.version, 2);
  assert.equal(b.colors.aqua, '#123456', 'the override applies');
  assert.equal(b.colors.ink, '#0E3540', 'untouched tokens read through');
  assert.equal(b.type.body.family, 'Inter', 'an empty section reads through');
  assert.equal(b.company.legalName, 'AragoCor Minerals LLC');
  assert.equal(b.legalFooter, 'Version two footer');
});

test('a pinned version reproduces its own letterhead, not the current one', () => {
  // Spec §3: reissuing a March 2027 invoice must not pick up today's brand.
  const v1 = loadBrandVersion(1);
  assert.equal(v1.version, 1);
  assert.equal(v1.colors.aqua, '#42A7B9');
  assert.equal(v1.legalFooter, DEFAULTS.legalFooter);

  const active = loadActiveBrand();
  assert.equal(active.version, 2, 'the active version is still v2');
  assert.notEqual(v1.colors.aqua, active.colors.aqua);
});

test('unreadable JSON in a column falls back instead of failing the render', () => {
  run(`INSERT INTO brand_config (version, effective_from, is_active, colors_json, type_json, company_json, legal_footer_text)
       VALUES (3, '2027-06-01', 0, 'not json{', '{}', '{}', 'x')`);
  const b = loadBrandVersion(3);
  assert.deepEqual(b.colors, DEFAULTS.colors);
  run('DELETE FROM brand_config WHERE version = 3');
});

test('an empty table falls back to the static config', () => {
  const saved = all('SELECT * FROM brand_config');
  run('DELETE FROM brand_config');
  const b = loadActiveBrand();
  assert.equal(b.source, 'defaults');
  assert.equal(b.version, DEFAULTS.version);
  assert.equal(b.colors.ink, '#0E3540');
  assert.equal(b.legalFooter, DEFAULTS.legalFooter);

  for (const r of saved) {
    run(`INSERT INTO brand_config (version, effective_from, is_active, logo_full_url, logo_knockout_url, logo_mark_url,
         colors_json, type_json, company_json, legal_footer_text, legal_footer_internal, updated_by, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      r.version, r.effective_from, r.is_active, r.logo_full_url, r.logo_knockout_url, r.logo_mark_url,
      r.colors_json, r.type_json, r.company_json, r.legal_footer_text, r.legal_footer_internal,
      r.updated_by, r.updated_at);
  }
});

// ---- numbering guarantees ---------------------------------------------------

test('the invoice sequence is primed past every number Sales already issued', () => {
  run(`INSERT INTO customers (name) VALUES ('Numbering Test Co')`);
  const customerId = get(`SELECT id FROM customers WHERE name = 'Numbering Test Co'`).id;
  for (const n of ['INV-2026-9100', 'INV-2026-9142', 'INV-2024-0003']) {
    run('INSERT INTO invoices (invoice_number, customer_id, issue_date) VALUES (?, ?, ?)', n, customerId, '2026-07-01');
  }
  primeDocSequences(db);

  assert.equal(get(`SELECT next_seq FROM doc_sequences WHERE doc_type='invoice' AND year=2026`).next_seq, 9143);
  assert.equal(get(`SELECT next_seq FROM doc_sequences WHERE doc_type='invoice' AND year=2024`).next_seq, 4);

  // The number the register would hand out next must not already be on an invoice.
  const next = get(`SELECT next_seq FROM doc_sequences WHERE doc_type='invoice' AND year=2026`).next_seq;
  const candidate = `INV-2026-${String(next).padStart(4, '0')}`;
  assert.equal(get('SELECT 1 AS x FROM invoices WHERE invoice_number = ?', candidate), undefined);
});

test('priming never walks a sequence backwards', () => {
  run(`UPDATE doc_sequences SET next_seq = 99999 WHERE doc_type='invoice' AND year=2026`);
  primeDocSequences(db);
  assert.equal(get(`SELECT next_seq FROM doc_sequences WHERE doc_type='invoice' AND year=2026`).next_seq, 99999);
});

// ---- register guarantees ----------------------------------------------------

test('a document cannot be registered against a brand version that does not exist', () => {
  assert.throws(
    () => run(`INSERT INTO documents (doc_type, title, brand_version, created_by) VALUES ('invoice', 'x', 4242, 1)`),
    /FOREIGN KEY/
  );
});

test('two issued documents cannot share a number', () => {
  run(`INSERT INTO documents (doc_type, title, brand_version, created_by, doc_number, status)
       VALUES ('quote', 'First', 1, ?, 'QTE-2026-0001', 'issued')`, USER_ID);
  assert.throws(
    () => run(`INSERT INTO documents (doc_type, title, brand_version, created_by, doc_number, status)
               VALUES ('quote', 'Second', 1, ?, 'QTE-2026-0001', 'issued')`, USER_ID),
    /UNIQUE/
  );
});

test('drafts do not burn numbers — many can sit unnumbered at once', () => {
  for (const t of ['Draft A', 'Draft B', 'Draft C']) {
    run(`INSERT INTO documents (doc_type, title, brand_version, created_by) VALUES ('invoice', ?, 1, ?)`, t, USER_ID);
  }
  const drafts = all(`SELECT doc_number FROM documents WHERE status = 'draft'`);
  assert.ok(drafts.length >= 3);
  assert.ok(drafts.every((d) => d.doc_number === null), 'a draft carries no number');
});

test('only the four register statuses are accepted', () => {
  assert.throws(
    () => run(`INSERT INTO documents (doc_type, title, brand_version, created_by, status)
               VALUES ('invoice', 'x', 1, ?, 'deleted')`, USER_ID),
    /CHECK/
  );
});

test('an uploaded file is a register row too, and needs no number', () => {
  run(`INSERT INTO documents (doc_type, title, brand_version, created_by, status, file_format)
       VALUES ('uploaded', 'OMRI listing 2026', 1, ?, 'issued', 'pdf')`, USER_ID);
  const row = get(`SELECT doc_number, doc_type FROM documents WHERE title = 'OMRI listing 2026'`);
  assert.equal(row.doc_type, 'uploaded');
  assert.equal(row.doc_number, null);
});

test('a revision keeps the original number rather than allocating a new one', () => {
  run(`INSERT INTO documents (doc_type, title, brand_version, created_by, doc_number, status)
       VALUES ('invoice', 'Reissue me', 1, ?, 'INV-2026-8001', 'issued')`, USER_ID);
  const doc = get(`SELECT id, doc_number FROM documents WHERE doc_number = 'INV-2026-8001'`);
  run(`INSERT INTO document_revisions (document_id, revision_no, file_key, note, created_by)
       VALUES (?, 2, 'r2/key/v2.pdf', 'Corrected freight line', ?)`, doc.id, USER_ID);

  assert.equal(get('SELECT doc_number FROM documents WHERE id = ?', doc.id).doc_number, 'INV-2026-8001');
  assert.throws(
    () => run(`INSERT INTO document_revisions (document_id, revision_no, file_key, created_by) VALUES (?, 2, 'dup', ?)`, doc.id, USER_ID),
    /UNIQUE/
  );
});

// ---- allocation -------------------------------------------------------------
// Priming at boot is only a snapshot: Sales keeps minting INV numbers while the
// process runs. Allocation has to stay collision-proof regardless.

const { allocateDocNumber, formatDocNumber } = require('../src/doc-numbering');

test('formats a plain number and a site-scoped one', () => {
  assert.equal(formatDocNumber('invoice', 2026, 41), 'INV-2026-0041');
  assert.equal(formatDocNumber('invoice', 2026, 41, 'CA-STK-01'), 'INV-2026-0041-CA-STK-01');
  // Only invoices, POs and sample dispatches carry the site (spec §3.1).
  assert.equal(formatDocNumber('quote', 2026, 112, 'CA-STK-01'), 'QTE-2026-0112');
});

test('refuses a type it has no prefix for', () => {
  assert.throws(() => allocateDocNumber('one_pager', { year: 2030 }), /No number format/);
});

test('allocates consecutively, and only at the point of issue', () => {
  assert.equal(allocateDocNumber('letter', { year: 2031 }), 'LTR-2031-0001');
  assert.equal(allocateDocNumber('letter', { year: 2031 }), 'LTR-2031-0002');
  assert.equal(allocateDocNumber('letter', { year: 2031 }), 'LTR-2031-0003');
});

test('each type and year counts independently', () => {
  assert.equal(allocateDocNumber('quote', { year: 2032 }), 'QTE-2032-0001');
  assert.equal(allocateDocNumber('purchase_order', { year: 2032 }), 'PO-2032-0001');
  assert.equal(allocateDocNumber('quote', { year: 2033 }), 'QTE-2033-0001');
});

test('skips a number the Sales module minted after the sequence was primed', () => {
  const c = get(`SELECT id FROM customers WHERE name = 'Numbering Test Co'`);
  // Prime, then let Sales issue the very number the register was about to hand out.
  primeDocSequences(db);
  run(`INSERT INTO invoices (invoice_number, customer_id, issue_date) VALUES ('INV-2035-0001', ?, '2035-01-01')`, c.id);

  const allocated = allocateDocNumber('invoice', { year: 2035 });
  assert.equal(allocated, 'INV-2035-0002', 'the taken number is skipped, not reused');
  assert.equal(get('SELECT COUNT(*) AS n FROM invoices WHERE invoice_number = ?', allocated).n, 0);
});

test('skips a run of numbers Sales has taken, not just one', () => {
  const c = get(`SELECT id FROM customers WHERE name = 'Numbering Test Co'`);
  for (const n of ['INV-2036-0001', 'INV-2036-0002', 'INV-2036-0003']) {
    run('INSERT INTO invoices (invoice_number, customer_id, issue_date) VALUES (?, ?, ?)', n, c.id, '2036-01-01');
  }
  assert.equal(allocateDocNumber('invoice', { year: 2036 }), 'INV-2036-0004');
});

test('a site-scoped invoice still respects the plain numbers Sales holds', () => {
  const c = get(`SELECT id FROM customers WHERE name = 'Numbering Test Co'`);
  run(`INSERT INTO invoices (invoice_number, customer_id, issue_date) VALUES ('INV-2037-0001', ?, '2037-01-01')`, c.id);
  // INV-2037-0001-CA-STK-01 and INV-2037-0001 are both "the first invoice of
  // 2037" — the suffix must not be treated as a different number.
  assert.equal(allocateDocNumber('invoice', { year: 2037, siteCode: 'CA-STK-01' }), 'INV-2037-0002-CA-STK-01');
});

test('a number already in the register is never handed out twice', () => {
  run(`INSERT INTO documents (doc_type, title, brand_version, created_by, doc_number, status)
       VALUES ('quote', 'Held', 1, ?, 'QTE-2038-0001', 'issued')`, USER_ID);
  assert.equal(allocateDocNumber('quote', { year: 2038 }), 'QTE-2038-0002');
});

test('a site-scoped number in the register blocks its plain twin', () => {
  run(`INSERT INTO documents (doc_type, title, brand_version, created_by, doc_number, status)
       VALUES ('purchase_order', 'Held', 1, ?, 'PO-2039-0001-CA-STK-01', 'issued')`, USER_ID);
  assert.equal(allocateDocNumber('purchase_order', { year: 2039 }), 'PO-2039-0002');
});

test('allocated numbers survive being written to the register', () => {
  const n = allocateDocNumber('tds', { year: 2040 });
  run(`INSERT INTO documents (doc_type, title, brand_version, created_by, doc_number, status)
       VALUES ('tds', 'Oolitic aragonite TDS', 1, ?, ?, 'issued')`, USER_ID, n);
  assert.equal(get('SELECT doc_number FROM documents WHERE doc_number = ?', n).doc_number, n);
  assert.notEqual(allocateDocNumber('tds', { year: 2040 }), n);
});
