// Worker smoke test: runs the real Hono app in Node against a fake D1 binding
// backed by node:sqlite, seeded with the generated schema + demo data — no
// wrangler or workerd needed. Walks the samples lifecycle end to end (auth,
// roles, auto-approval, pull/ship gates, follow-ups, close, documents,
// metrics, the QuickBooks export) through worker.fetch().
//   npm test   (from worker/)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { generateKeyPairSync, createHmac, sign as rsaSign } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const workerDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// schema.sql / seed-demo.sql are generated artifacts — (re)build them so the
// smoke test always runs against the current schema and seed.
execSync('node --disable-warning=ExperimentalWarning scripts/make-seed-sql.js', { cwd: workerDir, stdio: 'pipe' });
const dbPath = path.join(os.tmpdir(), `aragocor-worker-smoke-${process.pid}.db`);
for (const s of ['', '-wal', '-shm']) fs.rmSync(dbPath + s, { force: true });
const raw = new DatabaseSync(dbPath);
raw.exec('PRAGMA foreign_keys = ON');
raw.exec(fs.readFileSync(path.join(workerDir, 'schema.sql'), 'utf8'));
raw.exec(fs.readFileSync(path.join(workerDir, 'seed-demo.sql'), 'utf8'));

// ---- minimal D1 shim over node:sqlite ---------------------------------------
// Real D1 hands BLOB columns back as a plain array of byte values, where
// node:sqlite returns a Buffer. The shim has to do the same or it cannot catch
// code that passes a stored file straight to new Response() — which downloads
// as the ASCII text "37,80,68,..." instead of the file.
const asD1Row = (row) => {
  if (!row) return row;
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Uint8Array || Buffer.isBuffer(v)) row[k] = Array.from(v);
  }
  return row;
};

// D1 caps a Worker invocation at 50 queries on the Free plan, counting each
// statement of a batch; the shim counts the same way (see "Query budget").
let queries = 0;
let dbDown = false; // simulates a D1 outage (see "/api/health")
let failBatchAt = null; // statement index at which the next batch fails (see "WP-4b")
let failQueryMatching = null; // a statement whose SQL matches this fails (see "WP-7")
let failQueryThrows = null; // what it throws, when not an Error
const refuse = (sql) => {
  if (dbDown) throw new Error('D1 is unavailable');
  if (failQueryMatching && failQueryMatching.test(sql)) throw failQueryThrows ?? new Error('injected query failure');
};
const bound = (sql, params) => ({
  _sql: sql,
  _params: params,
  first: async () => { refuse(sql); queries += 1; return asD1Row(raw.prepare(sql).get(...params)) ?? null; },
  all: async () => { refuse(sql); queries += 1; return { results: raw.prepare(sql).all(...params).map(asD1Row) }; },
  run: async () => {
    refuse(sql);
    queries += 1;
    const r = raw.prepare(sql).run(...params);
    return { meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
  },
});
const DB = {
  prepare: (sql) => ({ bind: (...params) => bound(sql, params) }),
  batch: async (stmts) => {
    raw.exec('BEGIN');
    try {
      const out = [];
      for (const [i, s] of stmts.entries()) {
        // A failure injected part-way through a batch (see "WP-4b"): D1 rolls
        // the whole batch back, and so does this.
        if (failBatchAt !== null && i === failBatchAt) throw new Error('injected batch failure');
        out.push(await s.run());
      }
      raw.exec('COMMIT');
      return out;
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  },
};
// ---- minimal R2 shim ---------------------------------------------------------
// Document bytes live in the bucket now, not in D1. An in-memory stand-in is
// enough to prove the split: what goes to the bucket must not appear in the
// database, and what comes back must be byte-identical.
const objects = new Map();
let vaultDown = false; // simulates an R2 outage (see "Write paths")
const VAULT = {
  put: async (key, bytes, opts) => {
    if (vaultDown) throw new Error('R2 is unavailable');
    objects.set(key, { bytes: Buffer.from(bytes), contentType: opts?.httpMetadata?.contentType });
    return { key };
  },
  // A range ({ offset, length } as the website files send it) is read the
  // way R2 reads it: that slice of the bytes, and the range given back.
  get: async (key, opts) => {
    const o = objects.get(key);
    if (!o) return null;
    const r = opts?.range;
    return {
      size: o.bytes.length,
      range: r,
      httpMetadata: { contentType: o.contentType },
      body: new Response(r ? o.bytes.subarray(r.offset, r.offset + r.length) : o.bytes).body,
    };
  },
  head: async (key) => (objects.has(key) ? { key, size: objects.get(key).bytes.length } : null),
  delete: async (keys) => { for (const k of [].concat(keys)) objects.delete(k); },
  list: async ({ prefix = '', limit = 1000 } = {}) => ({
    objects: [...objects.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit)
      .map((key) => ({ key, size: objects.get(key).bytes.length })),
    truncated: false,
  }),
};

const env = { DB, VAULT, JWT_SECRET: 'smoke-test-secret' };

const worker = (await import(path.join(workerDir, 'src/index.js'))).default;
const call = async (method, urlPath, { cookie, body } = {}) => {
  const req = new Request(`https://aragocor.test${urlPath}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  queries = 0;
  const res = await worker.fetch(req, env, {});
  const used = queries;
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, setCookie: res.headers.get('set-cookie'), queries: used };
};
const login = async (username) => {
  const r = await call('POST', '/api/auth/login', { body: { username, password: `${username}123` } });
  assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.data)}`);
  return String(r.setCookie).split(';')[0];
};

// ---- /api/health: what the deploy's Verify step and an uptime monitor read ----
// It runs a query, so a Worker that starts but cannot reach D1 reads as down,
// and it names the commit that is live (GIT_SHA from `wrangler deploy --var`).
{
  env.GIT_SHA = 'smoke-test-sha';
  const up = await call('GET', '/api/health');
  assert.equal(up.status, 200);
  assert.deepEqual(up.data, { ok: true, db: true, sha: 'smoke-test-sha' }, 'health runs a query and names the commit');
  dbDown = true;
  const down = await call('GET', '/api/health');
  dbDown = false;
  assert.equal(down.status, 503, 'a database outage is a 503, not a 200');
  assert.equal(down.data.db, false);
  assert.equal(down.data.sha, 'smoke-test-sha', 'and still says which commit is running');
  delete env.GIT_SHA;
  assert.equal((await call('GET', '/api/health')).data.sha, 'dev', 'without GIT_SHA (wrangler dev) the commit reads as dev');
}

// ---- the walk through the lifecycle -----------------------------------------
const andrew = await login('andrew');
const nick = await login('nick');
const shane = await login('shane');

const minerals = (await call('GET', '/api/minerals', { cookie: andrew })).data;
const bulk = minerals.find((m) => m.code === 'ARG-B');
const warehouses = (await call('GET', '/api/warehouses', { cookie: andrew })).data;
const plant = warehouses.find((w) => w.name === 'Stockton Plant Warehouse');
const customers = (await call('GET', '/api/customers', { cookie: andrew })).data;
const geo = customers.find((c) => c.name === 'GEO');

// auto-approval at 50 lb
const s1 = await call('POST', '/api/samples', { cookie: andrew, body: {
  customer_id: geo.id, mineral_id: bulk.id, quantity_lb: 50, purpose: 'Reef substrate evaluation',
} });
assert.equal(s1.status, 201, JSON.stringify(s1.data));
assert.equal(s1.data.status, 'approved');
assert.equal(s1.data.auto_approved, 1);
assert.match(s1.data.sample_no, /^SMP-CA-STK-01-\d{4}$/);

// >50 lb waits; staff can't approve; self-approval blocked; manager approves
const s2 = await call('POST', '/api/samples', { cookie: nick, body: {
  customer_id: geo.id, mineral_id: bulk.id, quantity_lb: 200, purpose: 'Bulk trial',
} });
assert.equal(s2.data.status, 'requested');
assert.equal((await call('POST', `/api/samples/${s2.data.id}/approve`, { cookie: andrew, body: {} })).status, 403);
assert.equal((await call('POST', `/api/samples/${s2.data.id}/approve`, { cookie: nick, body: {} })).status, 409);
assert.equal((await call('POST', `/api/samples/${s2.data.id}/approve`, { cookie: shane, body: {} })).status, 200);

// reject needs a reason
const s3 = await call('POST', '/api/samples', { cookie: andrew, body: {
  customer_id: geo.id, mineral_id: bulk.id, quantity_lb: 500, purpose: 'Oversize ask',
} });
assert.equal((await call('POST', `/api/samples/${s3.data.id}/reject`, { cookie: nick, body: {} })).status, 400);
const rej = await call('POST', `/api/samples/${s3.data.id}/reject`, { cookie: nick, body: { reason: 'Hold for next cargo' } });
assert.equal(rej.data.status, 'rejected');

// pull: staff blocked; lot required; values the material; stock untouched
assert.equal((await call('POST', `/api/samples/${s1.data.id}/pull`, { cookie: andrew, body: { warehouse_id: plant.id, lot_no: 'L1' } })).status, 403);
assert.equal((await call('POST', `/api/samples/${s1.data.id}/pull`, { cookie: shane, body: { warehouse_id: plant.id } })).status, 400);
const stockBefore = raw.prepare(
  `SELECT IFNULL(SUM(CASE type WHEN 'in' THEN quantity WHEN 'out' THEN -quantity ELSE quantity END),0) s FROM stock_movements WHERE mineral_id=? AND warehouse_id=?`
).get(bulk.id, plant.id).s;
const pulled = await call('POST', `/api/samples/${s1.data.id}/pull`, { cookie: shane, body: { lot_no: 'LOT-81', date: '2026-08-20' } });
assert.equal(pulled.status, 200, JSON.stringify(pulled.data));
assert.equal(pulled.data.status, 'pulled');
assert.equal(pulled.data.unit_value, bulk.price_per_unit, 'value snapshot taken at pull');
const stockAfter = raw.prepare(
  `SELECT IFNULL(SUM(CASE type WHEN 'in' THEN quantity WHEN 'out' THEN -quantity ELSE quantity END),0) s FROM stock_movements WHERE mineral_id=? AND warehouse_id=?`
).get(bulk.id, plant.id).s;
assert.equal(stockAfter, stockBefore, 'a pull moves no stock');
assert.ok(!raw.prepare(`SELECT id FROM stock_movements WHERE source='sample' AND reference=?`).get(s1.data.sample_no), 'no movement written');

// ship: tracking + COA gates, +7 day follow-up
assert.equal((await call('POST', `/api/samples/${s1.data.id}/ship`, { cookie: shane, body: {} })).status, 400);
assert.equal((await call('POST', `/api/samples/${s1.data.id}/ship`, { cookie: shane, body: { tracking_number: 'T1' } })).status, 409);
const pdfB64 = Buffer.from('%PDF-1.4 tiny').toString('base64');
const badDoc = await call('POST', `/api/samples/${s1.data.id}/documents`, { cookie: shane, body: { doc_type: 'contract', filename: 'x.pdf', mime: 'application/pdf', data_base64: pdfB64 } });
assert.equal(badDoc.status, 400);
const coaUp = await call('POST', `/api/samples/${s1.data.id}/documents`, { cookie: shane, body: { doc_type: 'coa', filename: 'coa.pdf', mime: 'application/pdf', data_base64: pdfB64 } });
assert.equal(coaUp.status, 201, JSON.stringify(coaUp.data));

// The COA has to come back down as the bytes that went up. This route and the
// attachments one serve stored files straight from D1, which returns BLOBs as
// number arrays — serving one unnormalized turns the file into ASCII digits.
const coaRes = await worker.fetch(new Request(`https://aragocor.test/api/samples/${s1.data.id}/documents/${coaUp.data.id}`, { headers: { Cookie: shane } }), env, {});
assert.equal(coaRes.status, 200, 'the stored COA is served');
const coaBytes = Buffer.from(await coaRes.arrayBuffer());
const coaExpected = Buffer.from(pdfB64, 'base64');
assert.equal(coaBytes.length, coaExpected.length, 'a sample COA is not re-serialized on the way out');
assert.ok(coaBytes.equals(coaExpected), 'the COA downloads byte-identical');
const shipped = await call('POST', `/api/samples/${s1.data.id}/ship`, { cookie: shane, body: { carrier: 'UPS', tracking_number: '1Z-TEST', date: '2026-08-21' } });
assert.equal(shipped.status, 200, JSON.stringify(shipped.data));
assert.equal(shipped.data.next_followup_at, '2026-08-28');

// document rules after shipping: no deletes, staff cannot delete anyway
const delStaff = await call('DELETE', `/api/samples/${s1.data.id}/documents/${coaUp.data.id}`, { cookie: andrew });
assert.equal(delStaff.status, 403);
const adminC = await login('admin');
const delShipped = await call('DELETE', `/api/samples/${s1.data.id}/documents/${coaUp.data.id}`, { cookie: adminC });
assert.equal(delShipped.status, 409);

// follow-up + close
const fu = await call('POST', `/api/samples/${s1.data.id}/followups`, { cookie: andrew, body: { summary: 'Left voicemail', next_followup_at: '2026-09-01' } });
assert.equal(fu.status, 200, JSON.stringify(fu.data));
assert.equal(fu.data.next_followup_at, '2026-09-01');
assert.equal((await call('POST', `/api/samples/${s1.data.id}/close`, { cookie: andrew, body: {} })).status, 400);
const geoOrder = raw.prepare('SELECT id FROM orders WHERE customer_id = ? LIMIT 1').get(geo.id);
assert.equal((await call('POST', `/api/samples/${s1.data.id}/close`, { cookie: andrew, body: { outcome: 'rejected' } })).status, 400, 'customer rejection needs a coded reason');
const closed = await call('POST', `/api/samples/${s1.data.id}/close`, { cookie: andrew, body: { outcome: 'trial_order', order_id: geoOrder.id } });
assert.equal(closed.status, 200, JSON.stringify(closed.data));
assert.equal(closed.data.status, 'closed');
assert.equal(closed.data.outcome, 'trial_order');
assert.equal(raw.prepare('SELECT pipeline_stage FROM customers WHERE id = ?').get(geo.id).pipeline_stage, 'customer',
  'a trial order makes the account a customer');

// inline account creation
const s4 = await call('POST', '/api/samples', { cookie: andrew, body: {
  mineral_id: bulk.id, quantity_lb: 25, purpose: 'Glass evaluation', segment: 'filler',
  new_account: { name: 'Sierra Glassworks' }, new_contact: { name: 'Imani Cole' },
} });
assert.equal(s4.status, 201, JSON.stringify(s4.data));
assert.equal(s4.data.customer_name, 'Sierra Glassworks');
assert.equal(s4.data.contact_name, 'Imani Cole');
assert.equal(s4.data.segment, 'filler');
assert.equal(s4.data.account_stage, 'sampling', 'a new sampled account starts at sampling');
// A new account on a sample request can take its billing address too (WP-10).
const s4b = await call('POST', '/api/samples', { cookie: andrew, body: {
  mineral_id: bulk.id, quantity_lb: 10, purpose: 'Tank trial', segment: 'aquaculture',
  new_account: { name: 'Harbor Aquatics', address: 'Pier 9\nSan Francisco, CA 94111' },
} });
assert.equal(s4b.status, 201, JSON.stringify(s4b.data));
assert.equal(raw.prepare(`SELECT address FROM customers WHERE name = 'Harbor Aquatics'`).get().address, 'Pier 9\nSan Francisco, CA 94111');
assert.equal(raw.prepare(`SELECT address FROM customers WHERE name = 'Sierra Glassworks'`).get().address, null, 'without one, none');
const tooLong = await call('POST', '/api/samples', { cookie: andrew, body: {
  mineral_id: bulk.id, quantity_lb: 10, purpose: 'Tank trial', segment: 'aquaculture',
  new_account: { name: 'Overlong Address Co', address: 'x'.repeat(401) },
} });
assert.equal(tooLong.status, 400, JSON.stringify(tooLong.data));
assert.equal(raw.prepare(`SELECT COUNT(*) AS n FROM customers WHERE name = 'Overlong Address Co'`).get().n, 0, 'and no company is made');

// metrics endpoint: shape + seeded fixtures
const metrics = await call('GET', '/api/samples/metrics', { cookie: andrew });
assert.equal(metrics.status, 200);
for (const k of ['pipeline', 'overdue', 'staleShipped', 'followupsDue', 'funnel']) assert.ok(k in metrics.data, k);
assert.equal(metrics.data.funnel.length, 6);
assert.ok(metrics.data.overdue.some((s) => s.sample_no === 'SMP-CA-STK-01-0003'));
assert.ok(metrics.data.staleShipped.some((s) => s.sample_no === 'SMP-CA-STK-01-0001'));
assert.ok(metrics.data.followupsDue.some((s) => s.sample_no === 'SMP-CA-STK-01-0002'));

// QuickBooks export: the pulled sample becomes a Marketing line, valued from the sample itself
const sQb = await call('POST', '/api/samples', { cookie: andrew, body: { customer_id: geo.id, mineral_id: bulk.id, quantity_lb: 50, purpose: 'QB export check' } });
assert.equal(sQb.status, 201);
await call('POST', `/api/samples/${sQb.data.id}/pull`, { cookie: shane, body: { warehouse_id: plant.id, lot_no: 'LOT-QB', date: '2026-03-15' } });
const csvRes = await worker.fetch(new Request('https://aragocor.test/api/backup/quickbooks/expenses.csv?month=2026-03', { headers: { Cookie: nick } }), env, {});
assert.equal(csvRes.status, 200);
const csvText = await csvRes.text();
assert.ok(csvText.includes(`${sQb.data.sample_no},Sample program,Marketing,5.90`), csvText);
const bankText = await (await worker.fetch(new Request('https://aragocor.test/api/backup/quickbooks/bank.csv?month=2026-03', { headers: { Cookie: nick } }), env, {})).text();
assert.ok(!bankText.includes(sQb.data.sample_no), 'non-cash lines stay out of the bank feed');

// ---- documents module: the invoice flow, same rules as the Express side ----
// A stand-in for what @react-pdf/renderer produces in the browser.
const FAKE_PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64');

// brand config seeded and loading from D1, not the static fallback
const brandRes = await call('GET', '/api/documents/brand', { cookie: shane });
assert.equal(brandRes.status, 200);
assert.equal(brandRes.data.source, 'db', 'the seeded brand row is what loads');
assert.equal(brandRes.data.version, 1);
assert.equal(brandRes.data.colors.ink, '#0E3540');
assert.equal(brandRes.data.logo.maxWidthIn, 1.2, 'the raster cap stays a code decision');

// an invoice raised through Sales, then rendered as a document
const dOrder = await call('POST', '/api/orders', { cookie: shane, body: {
  customer_id: geo.id, warehouse_id: plant.id, order_date: '2026-09-02',
  items: [{ mineral_id: bulk.id, quantity: 12, unit_price: 250 }],
} });
assert.equal(dOrder.status, 201, JSON.stringify(dOrder.data));
await call('POST', `/api/orders/${dOrder.data.id}/confirm`, { cookie: shane });
const dInvoice = await call('POST', `/api/orders/${dOrder.data.id}/invoice`, { cookie: shane, body: { issue_date: '2026-09-02', due_date: '2026-10-02' } });
assert.equal(dInvoice.status, 201, JSON.stringify(dInvoice.data));
const invId = dInvoice.data.invoice_id;
const invRow0 = raw.prepare('SELECT invoice_number FROM invoices WHERE id = ?').get(invId);

// the Sales record maps into Invoice.tsx's InvoiceData shape
const mapped = await call('GET', `/api/documents/invoice-data/${invId}`, { cookie: shane });
assert.equal(mapped.status, 200);
assert.equal(mapped.data.docNumber, invRow0.invoice_number);
assert.equal(mapped.data.terms, 'Net 30');
assert.equal(mapped.data.lines[0].unit, 't', 'bulk product is priced per ton, the metric ton by default');
assert.equal(mapped.data.unitNote, 't = metric ton (2,204.6 lb)', 'and the document says which ton');
assert.equal(mapped.data.lines[0].amount, 3000);
assert.equal(mapped.data.total, 3000);
assert.equal(mapped.data.payment.bank, '', 'the bank details are empty until Settings → Brand has them');
assert.deepEqual(mapped.data.remittance, [], 'no payment copy is invented: the invoice footer is a brand setting');

// WP-10: the billing address. Saved on the company it comes back as typed
// (trimmed), and the invoice's "Bill to" carries it line by line.
{
  const geoNow = (await call('GET', `/api/customers/${geo.id}`, { cookie: andrew })).data;
  const saved = await call('PUT', `/api/customers/${geo.id}`, { cookie: andrew, body: { ...geoNow, address: ' 1200 Harbor Way, Suite 4\n  Tampa, FL 33602\n\nUSA \n' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.address, '1200 Harbor Way, Suite 4\n  Tampa, FL 33602\n\nUSA', 'saved, and returned');
  const geoAfter = (await call('GET', `/api/customers/${geo.id}`, { cookie: andrew })).data;
  assert.equal(geoAfter.address, saved.data.address);
  assert.deepEqual([geoAfter.name, geoAfter.contact_name, geoAfter.email, geoAfter.country], [geoNow.name, geoNow.contact_name, geoNow.email, geoNow.country], 'nothing else on the company changed');
  const billTo = (await call('GET', `/api/documents/invoice-data/${invId}`, { cookie: shane })).data.customer;
  assert.deepEqual({ ...billTo }, JSON.parse(JSON.stringify({ name: geoNow.name, attention: geoNow.contact_name || undefined, address: ['1200 Harbor Way, Suite 4', 'Tampa, FL 33602', 'USA'] })),
    'the invoice data has the address lines, and the address is the whole block: the location is not printed under it');
  const leadOf = (c) => [c.source, c.segment, c.owner_id, c.ask];
  assert.deepEqual(leadOf(geoAfter), leadOf(geoNow), 'the lead fields are kept too');
  // Too long, too many lines, or not text: refused, and nothing changes.
  for (const address of [`${'x'.repeat(401)}`, Array.from({ length: 9 }, (_, i) => `line ${i + 1}`).join('\n'), ['a', 'b']]) {
    const r = await call('PUT', `/api/customers/${geo.id}`, { cookie: andrew, body: { ...geoNow, address } });
    assert.equal(r.status, 400, JSON.stringify(r.data));
  }
  assert.equal((await call('GET', `/api/customers/${geo.id}`, { cookie: andrew })).data.address, saved.data.address);
  // Cleared, the invoice shows the location again.
  const cleared = await call('PUT', `/api/customers/${geo.id}`, { cookie: andrew, body: { ...geoNow, address: '   ' } });
  assert.equal(cleared.data.address, null);
  const plain = (await call('GET', `/api/documents/invoice-data/${invId}`, { cookie: shane })).data.customer;
  assert.deepEqual(plain.address, []);
  assert.equal(plain.country, geoNow.country || undefined, 'the location is back');
  assert.ok(geoNow.country, 'GEO has a location to show');
}

// draft burns no number; the tier comes from the §4 matrix on the total
const dDoc = await call('POST', '/api/documents', { cookie: shane, body: {
  doc_type: 'invoice', title: `Invoice ${invRow0.invoice_number}`,
  linked_type: 'invoice', linked_id: invId, amount: 1,
} });
assert.equal(dDoc.status, 200, JSON.stringify(dDoc.data));
assert.equal(dDoc.data.amount, 3000, 'the amount is read from the invoice, not taken from the request');
assert.equal(dDoc.data.doc_number, null, 'no number at draft');
assert.equal(dDoc.data.brand_version, 1, 'brand pinned at generation');
assert.equal(dDoc.data.requirement.count, 0, 'an invoice waits for no vote — the manager issuing it is the sign-off');
assert.equal((await call('POST', `/api/documents/${dDoc.data.id}/approve`, { cookie: nick })).status, 409, 'a vote is refused, not counted');
const donald = await login('donald');

assert.equal((await call('POST', `/api/documents/${dDoc.data.id}/issue`, { cookie: andrew, body: { file_base64: FAKE_PDF, file_format: 'pdf' } })).status,
  403, 'staff cannot issue');

// WP-11: the PDF prints "How to pay" from Settings → Brand, so until the bank
// details are there no invoice document is issued, and the message says where
// to go. The Brand screen's own save is exercised further down; here the
// active row is filled in directly, with test values, so the flow can go on.
const noBank = await call('POST', `/api/documents/${dDoc.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
assert.equal(noBank.status, 409, JSON.stringify(noBank.data));
assert.match(noBank.data.error, /Settings → Brand/);
assert.match(noBank.data.error, /bank name, routing number, account number/);
raw.prepare('UPDATE brand_config SET payment_json = ? WHERE is_active = 1')
  .run(JSON.stringify({ bank: 'Test Bank', routing: '000000000', account: '000000000' }));
assert.equal((await call('GET', `/api/documents/invoice-data/${invId}`, { cookie: shane })).data.payment.bank, 'Test Bank',
  'the invoice data carries the details once they are in');
const reserved = await call('POST', `/api/documents/${dDoc.data.id}/number`, { cookie: shane });
assert.equal(reserved.status, 200, JSON.stringify(reserved.data));
assert.equal(reserved.data.doc_number, invRow0.invoice_number, 'an invoice document reserves its invoice number');
const issued = await call('POST', `/api/documents/${dDoc.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
assert.equal(issued.status, 200, JSON.stringify(issued.data));
assert.equal(issued.data.status, 'issued');
assert.equal(issued.data.doc_number, invRow0.invoice_number, 'the document reuses the invoice number');

// the stored bytes come back down
const fileRes = await worker.fetch(new Request(`https://aragocor.test/api/documents/${dDoc.data.id}/file?download=1`, { headers: { Cookie: shane } }), env, {});
assert.equal(fileRes.status, 200);
assert.equal(fileRes.headers.get('content-type'), 'application/pdf');
const fileBytes = Buffer.from(await fileRes.arrayBuffer());
assert.equal(fileBytes.toString('utf8', 0, 8), '%PDF-1.4', 'bytes stored are bytes served');
// D1 returns BLOBs as number arrays; serving one without normalizing turns the
// file into the ASCII text "37,80,68,...". Guard the byte count and the bytes.
const expectedBytes = Buffer.from(FAKE_PDF, 'base64');
assert.equal(fileBytes.length, expectedBytes.length, 'the stored file is not re-serialized on the way out');
assert.ok(fileBytes.equals(expectedBytes), 'the downloaded file is byte-identical to the one issued');

// a reissue keeps the number and records a revision
const revised = await call('POST', `/api/documents/${dDoc.data.id}/revise`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf', note: 'Corrected freight' } });
assert.equal(revised.status, 200, JSON.stringify(revised.data));
assert.equal(revised.data.doc_number, invRow0.invoice_number);
assert.equal(revised.data.revisions.length, 1);
// A reissue prints the PDF again, so it needs the bank details just as an issue does.
raw.prepare('UPDATE brand_config SET payment_json = NULL WHERE is_active = 1').run();
const reviseNoBank = await call('POST', `/api/documents/${dDoc.data.id}/revise`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf', note: 'Again' } });
assert.equal(reviseNoBank.status, 409, JSON.stringify(reviseNoBank.data));
assert.match(reviseNoBank.data.error, /Settings → Brand/);
raw.prepare('UPDATE brand_config SET payment_json = ? WHERE is_active = 1')
  .run(JSON.stringify({ bank: 'Test Bank', routing: '000000000', account: '000000000' }));

// a quote allocates from the register instead
assert.equal((await call('POST', '/api/documents', { cookie: shane, body: { doc_type: 'quote', title: 'Quotation', amount: 200 } })).status,
  400, 'a quotation needs priced lines');
const bigClaim = await call('POST', '/api/documents', { cookie: andrew, body: {
  doc_type: 'quote', title: 'Claims nothing', amount: 0,
  payload: { lines: [{ description: 'Bulk', quantity: 1000, unitPrice: 250 }], total: 0 },
} });
assert.equal(bigClaim.data.amount, 250000, 'a quote is priced from its lines');
assert.equal(bigClaim.data.requirement.count, 0, 'and waits for no vote');
const quote = await call('POST', '/api/documents', { cookie: shane, body: {
  doc_type: 'quote', title: 'Quotation', payload: { lines: [{ description: 'Pallet', quantity: 1, unitPrice: 200 }] },
} });
assert.equal(quote.data.amount, 200);
const quoteNumber = await call('POST', `/api/documents/${quote.data.id}/number`, { cookie: shane });
assert.match(quoteNumber.data.doc_number, /^QTE-\d{4}-\d{4}$/, 'the number comes before the file');
assert.equal((await call('POST', `/api/documents/${quote.data.id}/number`, { cookie: shane })).data.doc_number,
  quoteNumber.data.doc_number, 'asking again burns nothing');
const quoteIssued = await call('POST', `/api/documents/${quote.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
assert.equal(quoteIssued.status, 200, JSON.stringify(quoteIssued.data));
assert.equal(quoteIssued.data.doc_number, quoteNumber.data.doc_number, 'issued under the number it was rendered with');

// voided, never deleted. An invoice's document is not voided on its own: the
// invoice is voided in Sales and its document goes with it (WP-4b).
const docAlone = await call('POST', `/api/documents/${dDoc.data.id}/void`, { cookie: shane, body: { reason: 'Superseded' } });
assert.equal(docAlone.status, 409, JSON.stringify(docAlone.data));
const invVoided = await call('POST', `/api/invoices/${invId}/void`, { cookie: shane });
assert.equal(invVoided.status, 200, JSON.stringify(invVoided.data));
const voided = await call('GET', `/api/documents/${dDoc.data.id}`, { cookie: shane });
assert.equal(voided.data.status, 'void');
assert.match(voided.data.void_reason, /voided in Sales/);
const stillThere = await call('GET', `/api/documents/${dDoc.data.id}`, { cookie: shane });
assert.equal(stillThere.status, 200, 'the register row survives a void');

// ---- register + assets vault -------------------------------------------------
// The row label has to survive the join chain on D1, not just on SQLite.
const reg = await call('GET', '/api/documents', { cookie: shane });
assert.equal(reg.status, 200);
const invRow = reg.data.find((d) => d.doc_number === invRow0.invoice_number);
assert.ok(invRow, 'the issued invoice document is in the register');
assert.equal(invRow.customer, 'GEO', 'the register resolves the customer through the invoice');
assert.equal(invRow.source, invRow0.invoice_number, 'and points back at the record it came from');

const byCustomer = await call('GET', `/api/documents?customer_id=${geo.id}`, { cookie: shane });
assert.ok(byCustomer.data.length >= 1);
assert.ok(byCustomer.data.every((d) => d.customer_id === geo.id));
const byType = await call('GET', '/api/documents?type=quote', { cookie: shane });
assert.ok(byType.data.every((d) => d.doc_type === 'quote'));
const searched = await call('GET', `/api/documents?q=${encodeURIComponent(invRow0.invoice_number)}`, { cookie: shane });
assert.ok(searched.data.length >= 1, 'search finds a document by its number');
assert.equal((await call('GET', '/api/documents?q=zzzznothing', { cookie: shane })).data.length, 0);

// the vault: a file this system did not generate
const uploaded = await call('POST', '/api/documents/upload', { cookie: andrew, body: {
  title: 'OMRI listing 2026', file_base64: FAKE_PDF, file_format: 'pdf',
  linked_type: 'customer', linked_id: geo.id,
} });
assert.equal(uploaded.status, 200, JSON.stringify(uploaded.data));
assert.equal(uploaded.data.doc_type, 'uploaded');
assert.equal(uploaded.data.status, 'issued');
assert.equal(uploaded.data.doc_number, null, 'the register does not number what it did not produce');

const upRes = await worker.fetch(new Request(`https://aragocor.test/api/documents/${uploaded.data.id}/file`, { headers: { Cookie: shane } }), env, {});
assert.equal(upRes.status, 200);
const upBytes = Buffer.from(await upRes.arrayBuffer());
assert.ok(upBytes.equals(Buffer.from(FAKE_PDF, 'base64')), 'the vault returns the bytes that went in');

assert.equal((await call('POST', '/api/documents/upload', { cookie: andrew, body: { file_base64: FAKE_PDF, file_format: 'pdf' } })).status, 400,
  'an upload with no title is refused — it would be unfindable');

// ---- quotes and convert-to-invoice on D1 -------------------------------------
const quotePayload = {
  customerId: geo.id,
  customer: { name: 'GEO', address: ['Tampa, FL'] },
  issueDate: '2026-09-02', validUntil: '2026-10-02', terms: 'Net 30',
  lines: [
    { description: 'Oolitic aragonite — bulk', grade: 'ARG-B', mineralId: bulk.id, quantity: 100, unit: 'tons', unitPrice: 240, amount: 24000 },
    { description: 'Oolitic aragonite — fines', grade: 'ARG-F', mineralId: null, quantity: 10, unit: 'tons', unitPrice: 185, amount: 1850 },
  ],
  subtotal: 25850, total: 25850, currency: 'USD',
};
const invoicesBeforeQuote = raw.prepare('SELECT COUNT(*) c FROM invoices').get().c;

const qDoc = await call('POST', '/api/documents', { cookie: shane, body: {
  doc_type: 'quote', title: 'Quotation for GEO', linked_type: 'customer', linked_id: geo.id,
  amount: quotePayload.total, site_code: 'CA-STK-01', payload: quotePayload,
} });
assert.equal(qDoc.status, 200, JSON.stringify(qDoc.data));
assert.equal(qDoc.data.payload.lines.length, 2, 'the quote keeps its lines on the document');
assert.equal(raw.prepare('SELECT COUNT(*) c FROM invoices').get().c, invoicesBeforeQuote,
  'drafting a quote bills nobody');

const qIssued = await call('POST', `/api/documents/${qDoc.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
assert.equal(qIssued.status, 200, JSON.stringify(qIssued.data));
assert.match(qIssued.data.doc_number, /^QTE-\d{4}-\d{4}$/, 'a quote takes a QTE number from the register');

const converted = await call('POST', `/api/documents/${qDoc.data.id}/convert`, { cookie: shane, body: { issue_date: '2026-09-10', due_date: '2026-10-10' } });
assert.equal(converted.status, 200, JSON.stringify(converted.data));
assert.match(converted.data.invoice_number, /^INV-\d{4}-\d{4}$/, 'the invoice takes its number from Sales');
const convItems = raw.prepare('SELECT description, quantity, unit_price, mineral_id FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(converted.data.invoice_id);
assert.equal(convItems.length, 2, 'both lines carried across');
assert.equal(convItems[0].quantity, 100);
assert.equal(convItems[0].unit_price, 240);
assert.equal(convItems[0].mineral_id, bulk.id, 'the catalogue link survives');

const again = await call('POST', `/api/documents/${qDoc.data.id}/convert`, { cookie: shane, body: {} });
assert.equal(again.status, 409, 'a quote cannot be converted twice');

const regAfter = await call('GET', '/api/documents', { cookie: shane });
const qRow = regAfter.data.find((d) => d.id === qDoc.data.id);
const iRow = regAfter.data.find((d) => d.id === converted.data.document.id);
assert.equal(iRow.source_document_number, qIssued.data.doc_number, 'the invoice points back at the quote');
assert.equal(qRow.status, 'issued', 'the quote is left as it was sent');

// WP-3: an invoice raised from a quote carries the freight, the terms and the
// customer's reference, and Google Ads is told the same figure the invoice bills.
{
  const co = await call('POST', '/api/customers', { cookie: shane, body: { name: 'Bayou Reef Supply', country: 'USA' } });
  assert.equal(co.status, 201, JSON.stringify(co.data));
  raw.prepare(`INSERT INTO lead_attribution (customer_id, gclid, click_at) VALUES (?, 'Cj0KCQjw_smoke_wp3', datetime('now', '-3 days'))`).run(co.data.id);
  const freightQuote = await call('POST', '/api/documents', { cookie: shane, body: {
    doc_type: 'quote', title: 'Quotation for Bayou Reef', linked_type: 'customer', linked_id: co.data.id, site_code: 'CA-STK-01',
    payload: {
      customerId: co.data.id, customer: { name: 'Bayou Reef Supply', address: ['Houma, LA'] },
      issueDate: '2026-09-02', validUntil: '2026-10-02', terms: 'Net 30 from invoice date', reference: 'PO-778', freight: 1850,
      lines: [{ description: 'Oolitic aragonite — bulk', grade: 'ARG-B', mineralId: bulk.id, quantity: 20, unit: 't', unitPrice: 300, amount: 6000 }],
      subtotal: 6000, total: 7850, currency: 'USD',
    },
  } });
  assert.equal(freightQuote.status, 200, JSON.stringify(freightQuote.data));
  assert.equal(freightQuote.data.amount, 7850, 'the quote is priced with its freight');
  assert.equal((await call('POST', `/api/documents/${freightQuote.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } })).status, 200);
  const raised = await call('POST', `/api/documents/${freightQuote.data.id}/convert`, { cookie: shane, body: { issue_date: '2026-09-10' } });
  assert.equal(raised.status, 200, JSON.stringify(raised.data));
  assert.equal(raised.data.invoice_total, 7850, 'goods plus freight');
  assert.equal(raised.data.due_date, '2026-10-10', 'Net 30 from the invoice date');
  const invRow = raw.prepare('SELECT due_date, notes, customer_po, quote_document_id FROM invoices WHERE id = ?').get(raised.data.invoice_id);
  assert.equal(invRow.due_date, '2026-10-10');
  assert.equal(invRow.customer_po, 'PO-778', 'the customer’s reference is the PO');
  assert.equal(invRow.quote_document_id, freightQuote.data.id, 'the link is a column, not a note');
  assert.equal(invRow.notes, null, 'no "Converted from quote" note — notes print on the PDF');
  const items = raw.prepare('SELECT description, quantity, unit_price FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(raised.data.invoice_id).map((r) => ({ ...r }));
  assert.deepEqual(items, [{ description: 'Oolitic aragonite — bulk', quantity: 20, unit_price: 300 }, { description: 'Freight', quantity: 1, unit_price: 1850 }]);
  assert.equal(raw.prepare(`SELECT SUM(quantity * unit_price) AS total FROM invoice_items WHERE invoice_id = ?`).get(raised.data.invoice_id).total, 7850);
  assert.equal(raised.data.document.amount, 7850, 'the invoice document commits to the same figure');
  assert.equal(raw.prepare(`SELECT value FROM ads_conversions WHERE customer_id = ? AND milestone = 'quote_accepted'`).get(co.data.id).value, 7850, 'Google is told what the invoice bills');
  const mappedPo = (await call('GET', `/api/documents/invoice-data/${raised.data.invoice_id}`, { cookie: shane })).data;
  assert.equal(mappedPo.poNumber, 'PO-778', 'the PDF prints the customer’s reference');
  assert.equal(mappedPo.total, 7850);
  // Terms that name no period, and no due date given: refused, not guessed.
  const vague = await call('POST', '/api/documents', { cookie: shane, body: {
    doc_type: 'quote', title: 'On receipt', linked_type: 'customer', linked_id: co.data.id,
    payload: { customerId: co.data.id, customer: { name: 'Bayou Reef Supply', address: [] }, issueDate: '2026-09-02', validUntil: '2026-10-02', terms: 'On receipt',
      lines: [{ description: 'Fines', quantity: 1, unit: 't', unitPrice: 100, amount: 100 }], subtotal: 100, total: 100, currency: 'USD' },
  } });
  await call('POST', `/api/documents/${vague.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
  const noDue = await call('POST', `/api/documents/${vague.data.id}/convert`, { cookie: shane, body: { issue_date: '2026-09-10' } });
  assert.equal(noDue.status, 400, JSON.stringify(noDue.data));
  assert.match(noDue.data.error, /Set a due date/);
  // Dates are checked before anything is written: a bad one is a 400, not a
  // 500 from the date maths, and never a due date stored as "garbage".
  const bad = (body) => call('POST', `/api/documents/${vague.data.id}/convert`, { cookie: shane, body });
  assert.match((await bad({ issue_date: 'garbage' })).data.error, /Issue date must be YYYY-MM-DD/);
  assert.match((await bad({ issue_date: '2026-09-10', due_date: 'garbage' })).data.error, /Due date must be YYYY-MM-DD/);
  assert.match((await bad({ issue_date: '2026-09-10', due_date: 123 })).data.error, /Due date must be YYYY-MM-DD/);
  assert.match((await bad({ issue_date: '2026-09-10', due_date: '2026-09-09' })).data.error, /cannot be before the invoice date/);
  assert.equal((await call('POST', `/api/documents/${vague.data.id}/convert`, { cookie: shane, body: { issue_date: '2026-09-10', due_date: '2026-09-20' } })).status, 200, 'with one given it goes through');
  // "Net 99999999" is a typo, not terms: treated as saying nothing.
  const typo = await call('POST', '/api/documents', { cookie: shane, body: {
    doc_type: 'quote', title: 'Typo terms', linked_type: 'customer', linked_id: co.data.id,
    payload: { customerId: co.data.id, customer: { name: 'Bayou Reef Supply', address: [] }, issueDate: '2026-09-02', validUntil: '2026-10-02', terms: 'Net 99999999',
      lines: [{ description: 'Fines', quantity: 1, unit: 't', unitPrice: 100, amount: 100 }], subtotal: 100, total: 100, currency: 'USD' },
  } });
  await call('POST', `/api/documents/${typo.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
  const typoRes = await call('POST', `/api/documents/${typo.data.id}/convert`, { cookie: shane, body: { issue_date: '2026-09-10' } });
  assert.equal(typoRes.status, 400, JSON.stringify(typoRes.data));
  assert.match(typoRes.data.error, /Set a due date/);
  // The app's order: the customer says yes first (Google is told the quote's
  // figure then), and the invoice raised afterwards bills the same figure.
  const co2 = await call('POST', '/api/customers', { cookie: shane, body: { name: 'Delta Shell Co', country: 'USA' } });
  raw.prepare(`INSERT INTO lead_attribution (customer_id, gclid, click_at) VALUES (?, 'Cj0KCQjw_smoke_wp3b', datetime('now', '-3 days'))`).run(co2.data.id);
  const deltaQuote = await call('POST', '/api/documents', { cookie: shane, body: {
    doc_type: 'quote', title: 'Quotation for Delta', linked_type: 'customer', linked_id: co2.data.id, site_code: 'CA-STK-01',
    payload: { customerId: co2.data.id, customer: { name: 'Delta Shell Co', address: [] }, issueDate: '2026-09-02', validUntil: '2026-10-02', terms: 'Net 15', freight: 120,
      lines: [{ description: 'Oolitic aragonite — fines', quantity: 2, unit: 't', unitPrice: 190, amount: 380 }], subtotal: 380, total: 500, currency: 'USD' },
  } });
  assert.equal((await call('POST', `/api/documents/${deltaQuote.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } })).status, 200);
  assert.equal((await call('POST', `/api/documents/${deltaQuote.data.id}/outcome`, { cookie: shane, body: { outcome: 'accepted' } })).status, 200);
  const deltaInv = await call('POST', `/api/documents/${deltaQuote.data.id}/convert`, { cookie: shane, body: { issue_date: '2026-09-10' } });
  assert.equal(deltaInv.status, 200, JSON.stringify(deltaInv.data));
  assert.equal(deltaInv.data.invoice_total, 500);
  assert.equal(deltaInv.data.due_date, '2026-09-25', 'Net 15');
  assert.equal(raw.prepare(`SELECT value FROM ads_conversions WHERE customer_id = ? AND milestone = 'quote_accepted'`).get(co2.data.id).value, 500, 'accepted first, then raised: Google still has the invoice’s figure');
}

// ---- the vault: bytes in R2, index in D1 -------------------------------------
// The point of the split. A file this system did not generate goes to the
// bucket; the database records only what is there.
const bigBytes = Buffer.alloc(300 * 1024, 0x41);
bigBytes.write('%PDF-1.4');
const deck = await call('POST', '/api/documents/upload', { cookie: shane, body: {
  title: 'Capability deck 2026', filename: 'capability-deck-2026.pdf',
  file_base64: bigBytes.toString('base64'), file_format: 'pdf',
} });
assert.equal(deck.status, 200, JSON.stringify(deck.data));
assert.equal(deck.data.file_size, bigBytes.length, 'a 300 KB file is unremarkable now the bytes leave D1');

const idx = raw.prepare('SELECT version, r2_key, filename, content_type, size, uploaded_by, uploaded_at FROM document_files WHERE document_id = ?').all(deck.data.id);
assert.equal(idx.length, 1);
assert.equal(idx[0].version, 1);
assert.equal(idx[0].filename, 'capability-deck-2026.pdf', 'the name it arrived with is kept');
assert.notEqual(idx[0].r2_key, idx[0].filename, 'and is not the object key');
assert.equal(idx[0].size, bigBytes.length);
assert.ok(idx[0].uploaded_by, 'the uploader is recorded');
assert.ok(idx[0].uploaded_at, 'and when');

// Nothing binary in the database.
const fileCols = raw.prepare('SELECT name FROM pragma_table_info(?)').all('document_files').map((r) => r.name);
assert.ok(!fileCols.includes('data'), 'the index carries no blob column');
assert.ok(objects.has(idx[0].r2_key), 'the bytes are in the bucket');
assert.equal(objects.get(idx[0].r2_key).bytes.length, bigBytes.length);

// Download comes back byte-identical, streamed out of the bucket.
const deckRes = await worker.fetch(new Request(`https://aragocor.test/api/documents/${deck.data.id}/file?download=1`, { headers: { Cookie: shane } }), env, {});
assert.equal(deckRes.status, 200);
assert.match(deckRes.headers.get('content-disposition'), /capability-deck-2026\.pdf/, 'it downloads under its own name');
const deckBack = Buffer.from(await deckRes.arrayBuffer());
assert.ok(deckBack.equals(bigBytes), 'the bytes out are the bytes in');

// Versioning: a second upload against the same document is version 2, and
// version 1 is still there.
const v2 = Buffer.alloc(1024, 0x42); v2.write('%PDF-1.4');
const deckRev = await call('POST', `/api/documents/${deck.data.id}/revise`, { cookie: shane, body: {
  file_base64: v2.toString('base64'), file_format: 'pdf', filename: 'capability-deck-2026-rev-b.pdf',
  note: 'Revision B',
} });
assert.equal(deckRev.status, 200, JSON.stringify(deckRev.data));

const versions = await call('GET', `/api/documents/${deck.data.id}/files`, { cookie: shane });
assert.equal(versions.status, 200);
assert.equal(versions.data.length, 2, 'both versions are listed');
assert.equal(versions.data[0].version, 2, 'newest first');
assert.equal(versions.data[0].note, 'Revision B');
assert.ok(versions.data[0].uploaded_by_name, 'the list says who');

const oldRes = await worker.fetch(new Request(`https://aragocor.test/api/documents/${deck.data.id}/file?version=1`, { headers: { Cookie: shane } }), env, {});
assert.equal(oldRes.status, 200, 'an earlier version is still downloadable');
const oldBack = Buffer.from(await oldRes.arrayBuffer());
assert.ok(oldBack.equals(bigBytes), 'and is unchanged — a superseded object is not overwritten');

const missing = await call('GET', `/api/documents/${deck.data.id}/file?version=99`, { cookie: shane });
assert.equal(missing.status, 404);

// ---- technical data sheets on D1 ---------------------------------------------
const fmt = await call('GET', '/api/documents/tds-format', { cookie: shane });
assert.equal(fmt.status, 200);
assert.ok(fmt.data.version >= 1, 'the shared format is served for the website');
assert.ok(fmt.data.sections.some((x) => x.key === 'analysis'));

const tdsDoc = await call('POST', '/api/documents', { cookie: shane, body: {
  doc_type: 'tds', title: 'Oolitic Aragonite — Bulk — technical data sheet',
  payload: { formatVersion: fmt.data.version, productName: 'Oolitic Aragonite — Bulk', gradeCode: 'ARG-B',
             analysis: { caco3: '96.2' }, physical: {}, gradation: {},
             revision: { revision: 'A', date: '2026-09-02' } },
} });
assert.equal(tdsDoc.status, 200, JSON.stringify(tdsDoc.data));
assert.equal(tdsDoc.data.requirement.count, 1, 'a sheet needs a technical review even at no value');

const tdsEarly = await call('POST', `/api/documents/${tdsDoc.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
assert.equal(tdsEarly.status, 409, 'no issue without the review');

await call('POST', `/api/documents/${tdsDoc.data.id}/submit`, { cookie: shane });
await call('POST', `/api/documents/${tdsDoc.data.id}/approve`, { cookie: donald, body: {} });
const tdsIssued = await call('POST', `/api/documents/${tdsDoc.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
assert.equal(tdsIssued.status, 200, JSON.stringify(tdsIssued.data));
// Spec §3.1: the existing scheme, kept — no year, three digits.
assert.match(tdsIssued.data.doc_number, /^TDS-OA-\d{3}$/, `expected TDS-OA-NNN, got ${tdsIssued.data.doc_number}`);
assert.equal(raw.prepare("SELECT year FROM doc_sequences WHERE doc_type = 'tds'").get().year, 0,
  'the sheet sequence is not keyed by year');

// ---- Brand screen: versioned saves on D1 ------------------------------------
// The flip has to be atomic and ordered: idx_brand_config_active permits one
// active row, and D1 has no interactive transaction, so it goes through batch().
const brandRead = await call('GET', '/api/brand', { cookie: shane });
assert.equal(brandRead.status, 200);
assert.equal(brandRead.data.active.version, 1);
assert.equal(brandRead.data.versions.length, 1);

const notAllowed = await call('POST', '/api/brand', { cookie: shane, body: { legalFooter: 'x' } });
assert.equal(notAllowed.status, 403, 'a manager does not set the brand (spec §7)');

const saved = await call('POST', '/api/brand', { cookie: donald, body: { colors: { aqua: '#1B8A9C' } } });
assert.equal(saved.status, 200, JSON.stringify(saved.data));
assert.equal(saved.data.version, 2, 'a save writes a new version');
assert.equal(saved.data.colors.aqua, '#1B8A9C');
assert.equal(saved.data.colors.ink, '#0E3540', 'untouched tokens carry forward');
assert.equal(
  raw.prepare('SELECT COUNT(*) c FROM brand_config WHERE is_active = 1').get().c, 1,
  'exactly one active version after the batch'
);
assert.equal(raw.prepare('SELECT is_active FROM brand_config WHERE version = 1').get().is_active, 0);

// v1 is untouched, so a document pinned to it still renders its own letterhead
const pinnedV1 = await call('GET', '/api/documents/brand?version=1', { cookie: shane });
assert.equal(pinnedV1.data.colors.aqua, '#42A7B9', 'version 1 keeps its own colors');

const badHex = await call('POST', '/api/brand', { cookie: donald, body: { colors: { ink: 'navy' } } });
assert.equal(badHex.status, 400);
const notEditable = await call('POST', '/api/brand', { cookie: donald, body: { page: { marginLeftPt: 10 } } });
assert.equal(notEditable.status, 400, 'page geometry is not a Brand-screen field');

const restored = await call('POST', '/api/brand/versions/1/restore', { cookie: donald });
assert.equal(restored.status, 200, JSON.stringify(restored.data));
assert.equal(restored.data.version, 3, 'a restore moves forward rather than rewriting history');
assert.equal(restored.data.colors.aqua, '#42A7B9');

// WP-11: "How to pay" and the ton the business sells by are brand settings,
// saved as a version like any other change, and every version carries them.
assert.equal(restored.data.payment.bank, 'Test Bank', 'a restore carries the payment details of the version it restores');
assert.equal(restored.data.units.sales, 'metric', 'the metric ton until someone says otherwise');
const paySaved = await call('POST', '/api/brand', { cookie: donald, body: {
  payment: { chequePayee: 'AragoCor Minerals LLC', remitTo: 'PO Box 1\nStockton, CA 95207', invoiceFooter: 'Thank you for your business.' },
  units: { sales: 'short' },
} });
assert.equal(paySaved.status, 200, JSON.stringify(paySaved.data));
assert.equal(paySaved.data.version, 4);
assert.equal(paySaved.data.payment.bank, 'Test Bank', 'fields left out of a save carry forward');
assert.equal(paySaved.data.payment.chequePayee, 'AragoCor Minerals LLC');
assert.equal(paySaved.data.units.sales, 'short');
assert.equal(paySaved.data.units.lbPerTon, 2000);
assert.equal((await call('POST', '/api/brand', { cookie: donald, body: { units: { sales: 'long' } } })).status, 400, 'the metric or the short ton, nothing else');
assert.equal((await call('POST', '/api/brand', { cookie: donald, body: { payment: { iban: 'x' } } })).status, 400, 'only the known payment fields');
assert.equal((await call('POST', '/api/brand', { cookie: shane, body: { payment: { bank: 'x' } } })).status, 403, 'executives only, like every brand change');
// Documents print the short ton and its note, and a sample's pounds convert at 2,000 lb.
const shortMapped = await call('GET', `/api/documents/invoice-data/${invId}`, { cookie: shane });
assert.equal(shortMapped.data.lines[0].unit, 'short ton');
assert.equal(shortMapped.data.unitNote, 'short ton = 2,000 lb');
assert.deepEqual(shortMapped.data.payment.remitTo, ['PO Box 1', 'Stockton, CA 95207']);
assert.equal(shortMapped.data.payment.chequePayableTo, 'AragoCor Minerals LLC');
assert.deepEqual(shortMapped.data.remittance, ['Thank you for your business.'], 'the invoice footer prints under How to pay');
const shortCsv = await (await worker.fetch(new Request('https://aragocor.test/api/backup/quickbooks/expenses.csv?month=2026-03', { headers: { Cookie: nick } }), env, {})).text();
assert.ok(shortCsv.includes(`${sQb.data.sample_no},Sample program,Marketing,6.50`), `50 lb at $260 a short ton is $6.50: ${shortCsv}`);
// Back to the metric ton for the rest of the walk.
const metricAgain = await call('POST', '/api/brand', { cookie: donald, body: { units: { sales: 'metric' } } });
assert.equal(metricAgain.data.version, 5);
assert.equal(metricAgain.data.units.sales, 'metric');
assert.equal((await call('GET', `/api/documents/invoice-data/${invId}`, { cookie: shane })).data.lines[0].unit, 't');
// Restoring a version saved before the bank details existed brings its colours
// back but keeps the active "How to pay": a rollback must not stop invoices.
raw.prepare('UPDATE brand_config SET payment_json = NULL WHERE version = 2').run();
const restoredOld = await call('POST', '/api/brand/versions/2/restore', { cookie: donald });
assert.equal(restoredOld.status, 200, JSON.stringify(restoredOld.data));
assert.equal(restoredOld.data.version, 6);
assert.equal(restoredOld.data.colors.aqua, '#1B8A9C', 'version 2 colours are back');
assert.equal(restoredOld.data.payment.bank, 'Test Bank', 'the bank details stay');
assert.equal(restoredOld.data.payment.chequePayee, 'AragoCor Minerals LLC');

// ---- Asset locker -----------------------------------------------------------
// The rules are the Express side's (server/test/locker.test.js walks every
// edge). What the port has to prove is that the renewal status comes out of
// D1's date arithmetic, counted from California's today, the change is stamped from the Hono context, and the
// JSON backup — the restore path on D1 — carries both tables.
const { today, addDays } = await import(path.join(workerDir, 'src/validate.js'));
const inDays = (n) => addDays(today(), n); // from today in California, as the status counts
assert.equal((await call('POST', '/api/locker/domains', { cookie: andrew, body: { domain: 'staff.example' } })).status, 403);
const domain = await call('POST', '/api/locker/domains', { cookie: shane, body: {
  domain: 'https://www.AragoCorMinerals.com/about', registrar: 'GoDaddy', expires_on: inDays(10), auto_renew: false,
} });
assert.equal(domain.status, 201, JSON.stringify(domain.data));
assert.equal(domain.data.domain, 'aragocorminerals.com', 'a pasted address reduces to its domain');
const repeat = await call('POST', '/api/locker/domains', { cookie: nick, body: { domain: 'ARAGOCORMINERALS.COM' } });
assert.equal(repeat.status, 409);
assert.equal(repeat.data.error, 'That domain is already listed');
await call('POST', '/api/locker/domains', { cookie: shane, body: { domain: 'lapsed.example', expires_on: inDays(-2), auto_renew: true } });
const lockerDomains = Object.fromEntries(
  (await call('GET', '/api/locker/domains', { cookie: andrew })).data.map((d) => [d.domain, d])
);
assert.equal(lockerDomains['aragocorminerals.com'].renewal, 'due');
assert.equal(lockerDomains['aragocorminerals.com'].days_left, 10);
assert.equal(lockerDomains['aragocorminerals.com'].updated_by_name, 'Shane (Site Lead — Stockton)');
assert.equal(lockerDomains['lapsed.example'].renewal, 'check', 'past its date on auto-renew: confirm it');

const scriptLink = await call('POST', '/api/locker/links', { cookie: shane, body: {
  title: 'RFP tracker', url: 'javascript:alert(document.cookie)', category: 'Sales & bids',
} });
assert.equal(scriptLink.status, 400, 'a javascript: link is never stored');
const loginLink = await call('POST', '/api/locker/links', { cookie: shane, body: {
  title: 'RFP tracker', url: 'https://andrew:hunter2@tracker.example.com', category: 'Sales & bids',
} });
assert.equal(loginLink.status, 400, 'nor is a password inside one');
const rfp = await call('POST', '/api/locker/links', { cookie: shane, body: {
  title: 'RFP tracker', url: 'docs.google.com/spreadsheets/d/abc', category: 'Sales & bids', owner: 'Andrew',
} });
assert.equal(rfp.status, 201, JSON.stringify(rfp.data));
assert.equal(rfp.data.url, 'https://docs.google.com/spreadsheets/d/abc');
const rfpEdit = await call('PUT', `/api/locker/links/${rfp.data.id}`, { cookie: nick, body: { ...rfp.data, title: 'RFP tracker 2027' } });
assert.equal(rfpEdit.status, 200, JSON.stringify(rfpEdit.data));
const lockerLinks = (await call('GET', '/api/locker/links', { cookie: andrew })).data;
assert.equal(lockerLinks.find((l) => l.id === rfp.data.id).title, 'RFP tracker 2027');
assert.equal(lockerLinks.find((l) => l.id === rfp.data.id).updated_by_name, 'Nick (Finance)');
assert.equal((await call('DELETE', `/api/locker/links/${rfp.data.id}`, { cookie: andrew })).status, 403);

// Migration 0011 lists the company's domains and links (James, 8 Oct 2026).
// It runs on a live database the team already uses, so what they typed in
// first wins: the domain above (GoDaddy, ten days) stays as it is, and a link
// to an address already there is not added twice, however it was written.
{
  const { parseLink } = await import(path.join(workerDir, 'src/validate.js'));
  const theirs = await call('POST', '/api/locker/links', { cookie: shane, body: {
    title: 'Our website', url: 'HTTPS://WWW.AragoCorMinerals.com', category: 'Marketing',
  } });
  assert.equal(theirs.status, 201, JSON.stringify(theirs.data));
  // Written another way, straight into the table: case and a trailing slash aside, the same address.
  raw.prepare(`INSERT INTO asset_links (title, url, category) VALUES ('Data sheets', 'HTTPS://WWW.ARAGOCORMINERALS.COM/technical-data-sheet/', 'Compliance')`).run();
  const before = raw.prepare('SELECT COUNT(*) c FROM asset_links').get().c;
  const m11 = fs.readFileSync(path.join(workerDir, 'migrations/0011_domains_and_links.sql'), 'utf8');
  raw.exec(m11);
  raw.exec(m11);
  const listed = Object.fromEntries((await call('GET', '/api/locker/domains', { cookie: andrew })).data.map((d) => [d.domain, d]));
  assert.deepEqual([listed['aragocorminerals.com'].registrar, listed['aragocorminerals.com'].days_left], ['GoDaddy', 10], 'a domain already listed keeps what the team wrote');
  const added = ['aragonitesand.com', 'aragonitesoil.com', 'aragonitewater.com', 'aragonitefeed.com', 'aragonitecalcium.com', 'aragoniteglass.com', 'aragoniteplastic.com'];
  for (const name of added) {
    const d = listed[name];
    assert.ok(d, `${name} is listed`);
    assert.ok(d.registrar && d.dns_host && d.purpose && d.notes, `${name} says where it is and what it does`);
    assert.match(d.expires_on, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(d.auto_renew, 0, 'auto-renew unchecked, so the lapse warning stays on');
    // The status follows the date whatever day the test runs.
    assert.equal(d.renewal, d.days_left < 0 ? 'expired' : d.days_left <= 30 ? 'due' : 'ok', name);
    const again = await call('POST', '/api/locker/domains', { cookie: shane, body: { domain: `https://www.${name.toUpperCase()}/` } });
    assert.equal(again.status, 409, `${name} is stored as the app stores a domain`);
  }
  const links = raw.prepare('SELECT * FROM asset_links').all();
  assert.equal(links.length, before + 8, 'eight links added once; the website and the data sheets not twice');
  assert.equal(links.filter((l) => /aragocorminerals\.com\/?$/i.test(l.url)).map((l) => l.title).join(), 'Our website');
  assert.equal(links.filter((l) => /technical-data-sheet\/?$/i.test(l.url)).map((l) => l.title).join(), 'Data sheets');
  for (const l of links) {
    const url = parseLink(l.url);
    assert.ok(url && url.protocol === 'https:' && !url.username && !url.password, `${l.title}: a plain https link, as the app takes`);
    assert.ok(l.title && l.category);
  }
  assert.equal((await call('GET', '/api/locker/links', { cookie: andrew })).data.length, links.length);

  // Migration 0012 corrects three of 0011's notes, only where they still read as 0011 wrote them.
  const m12 = fs.readFileSync(path.join(workerDir, 'migrations/0012_link_notes_corrected.sql'), 'utf8');
  // The website link as 0011 would have written it, had the team not listed theirs first.
  raw.prepare('INSERT INTO asset_links (title, url, category, notes) VALUES (?, ?, ?, ?)').run('Website: www.aragocorminerals.com', 'https://www.aragocorminerals.com/', 'Marketing',
    "The public site. Its enquiry form puts each lead on Leads & customers (from 29 Sep 2026; earlier ones are in the website's enquiries database).");
  raw.exec(m12);
  raw.exec(m12);
  const noteOf = (url) => raw.prepare('SELECT notes FROM asset_links WHERE url = ?').get(url)?.notes;
  assert.match(noteOf('https://www.aragocorminerals.com/api/health'), /does not count towards "ok"/);
  assert.match(noteOf('https://supabase.com/dashboard/project/gvzaeqzpxukrrmgurclq'), /if it is still there.*28–29 Sep 2026/);
  assert.match(raw.prepare(`SELECT notes FROM asset_links WHERE title = 'Website: www.aragocorminerals.com'`).get().notes, /\(from 28–29 Sep 2026;/);
  assert.equal(raw.prepare(`SELECT notes FROM asset_links WHERE title = 'Our website'`).get().notes, null, 'what the team wrote is left alone');
}

// ---- Marketing --------------------------------------------------------------
// The rules are the Express side's (server/test/marketing.test.js walks every
// edge). What the port has to prove: marketing (staff) keeps these records on
// D1, the campaign totals come out of D1's subqueries, a campaign's history
// cannot be deleted, and ad spend is read against real Expenses.
const web = await call('POST', '/api/marketing/web-reports', { cookie: andrew, body: {
  month: '2026-09', users: 1840, sessions: 2415, views: 6120, engagement_rate: 58.4, key_events: 23,
  report_url: 'analytics.google.com/analytics/web/',
} });
assert.equal(web.status, 201, JSON.stringify(web.data));
assert.equal(web.data.report_url, 'https://analytics.google.com/analytics/web/');
assert.equal((await call('POST', '/api/marketing/web-reports', { cookie: andrew, body: { month: '2026-09' } })).status, 409);
assert.equal((await call('DELETE', `/api/marketing/web-reports/${web.data.id}`, { cookie: andrew })).status, 403, 'a manager deletes');

const campaign = await call('POST', '/api/marketing/campaigns', { cookie: andrew, body: {
  name: 'Aquaculture — search', status: 'active', monthly_budget: 1500, landing_page: 'aragocorminerals.com/aquaculture',
} });
assert.equal(campaign.status, 201, JSON.stringify(campaign.data));
assert.equal((await call('POST', '/api/marketing/campaigns', { cookie: andrew, body: { name: 'AQUACULTURE — SEARCH', status: 'planned' } })).status,
  409, 'capitals do not make it another campaign');
const swapped = await call('POST', '/api/marketing/ad-results', { cookie: andrew, body: {
  campaign_id: campaign.data.id, month: '2026-09', impressions: 412, clicks: 18200, cost: 100, conversions: 1,
} });
assert.equal(swapped.status, 400, 'clicks above impressions are refused');
for (const [month, impressions, clicks, cost, conversions] of [['2026-09', 18200, 412, 1284.37, 9.5], ['2026-10', 20100, 455, 1402.1, 12]]) {
  const r = await call('POST', '/api/marketing/ad-results', { cookie: andrew, body: { campaign_id: campaign.data.id, month, impressions, clicks, cost, conversions } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
}
const listedCampaign = (await call('GET', '/api/marketing/campaigns', { cookie: andrew })).data.find((x) => x.id === campaign.data.id);
assert.equal(listedCampaign.months_reported, 2);
assert.equal(listedCampaign.last_month, '2026-10');
assert.equal(listedCampaign.total_conversions, 21.5);
assert.equal((await call('DELETE', `/api/marketing/campaigns/${campaign.data.id}`, { cookie: shane })).status, 409, 'its history is kept');

const adsExpense = await call('POST', '/api/expenses', { cookie: andrew, body: {
  date: '2031-10-01', vendor: 'Google Ads', category: 'Marketing', amount: 300, purpose: 'October search budget', site_code: 'CA-STK-01',
} });
assert.equal(adsExpense.status, 201, JSON.stringify(adsExpense.data));
const adSpend = (await call('GET', '/api/marketing/approved-ad-spend', { cookie: andrew })).data.find((r) => r.month === '2031-10');
assert.equal(adSpend.approved + adSpend.pending, 300, 'the Google Ads expense counts against October');

// Migration 0013 adds the Q4 Google Search pilot as a planned campaign (James,
// 8 Oct 2026): the budget is proposed, not approved, so planned, not active;
// once the team has changed it, running it again changes nothing.
{
  const m13 = fs.readFileSync(path.join(workerDir, 'migrations/0013_q4_search_campaign.sql'), 'utf8');
  raw.exec(m13);
  raw.exec(m13);
  const pilotOf = async () => (await call('GET', '/api/marketing/campaigns', { cookie: andrew })).data.filter((x) => x.name === 'Google Search pilot');
  const [pilot, ...more] = await pilotOf();
  assert.ok(pilot && more.length === 0, 'listed once');
  assert.deepEqual([pilot.status, pilot.monthly_budget, pilot.start_date], ['planned', 300, '2026-10-15']);
  assert.match(pilot.notes, /Proposed; not yet approved\./, 'the approval wording exactly as given');
  assert.match(pilot.goal, /Q4 targets, all channels: 10 qualified quote requests/);
  const kept = await call('PUT', `/api/marketing/campaigns/${pilot.id}`, { cookie: andrew, body: { ...pilot, status: 'active', notes: 'Approved at the Oct 14 meeting.' } });
  assert.equal(kept.status, 200, JSON.stringify(kept.data));
  raw.exec(m13);
  const [after] = await pilotOf();
  assert.deepEqual([after.status, after.notes], ['active', 'Approved at the Oct 14 meeting.'], 'what the team changed is left alone');
  // Back to planned, as the migration left it.
  assert.equal((await call('PUT', `/api/marketing/campaigns/${pilot.id}`, { cookie: andrew, body: { ...after, status: 'planned' } })).status, 200);
}

// ---- Spend is logged, not queued ---------------------------------------------
// A logged entry is on the books at once; a draft holds a place; anything can
// be edited in place — managers any entry, staff their own.
const draftBody = { date: '2031-09-01', vendor: 'Consultant', category: 'Other Operating', amount: 2500, purpose: 'Planning placeholder', site_code: 'CA-STK-01', draft: true };
const andrewsDraft = await call('POST', '/api/expenses', { cookie: andrew, body: draftBody });
assert.equal(andrewsDraft.status, 201, JSON.stringify(andrewsDraft.data));
assert.equal(andrewsDraft.data.status, 'draft');
const shanesEntry = await call('POST', '/api/expenses', { cookie: shane, body: { ...draftBody, draft: false, vendor: 'Lab' } });
assert.equal(shanesEntry.data.status, 'approved', 'logged spend is on the books at once');
assert.equal((await call('PUT', `/api/expenses/${shanesEntry.data.id}`, { cookie: andrew, body: { ...draftBody, vendor: 'Andrew edits' } })).status,
  403, "staff cannot edit someone else's entry");
assert.equal((await call('PUT', `/api/expenses/${andrewsDraft.data.id}`, { cookie: nick, body: { ...draftBody, vendor: 'Nick Consulting LLC' } })).status,
  200, 'a manager can edit anyone’s');
assert.equal((await call('PUT', `/api/expenses/${andrewsDraft.data.id}`, { cookie: andrew, body: { ...draftBody, amount: 2400 } })).status, 200, 'its owner can');
const edited = await call('PUT', `/api/expenses/${shanesEntry.data.id}`, { cookie: shane, body: { ...draftBody, draft: false, vendor: 'Lab', amount: 2600 } });
assert.equal(edited.status, 200, JSON.stringify(edited.data));
assert.equal(edited.data.amount, 2600, 'a logged entry is edited in place');
assert.equal((await call('PUT', `/api/expenses/${shanesEntry.data.id}`, { cookie: shane, body: { ...draftBody, draft: false, vendor: '' } })).status, 400, 'but keeps its vendor');
assert.equal((await call('POST', `/api/expenses/${andrewsDraft.data.id}/submit`, { cookie: andrew, body: {} })).status, 200, 'a draft goes on the books when logged');
assert.equal((await call('DELETE', `/api/expenses/${shanesEntry.data.id}`, { cookie: andrew })).status, 403, 'staff cannot remove logged spend');
assert.equal((await call('DELETE', `/api/expenses/${shanesEntry.data.id}`, { cookie: shane })).status, 200, 'a manager can');

// ---- Write paths D1 cannot wrap in a transaction ---------------------------
// Two lines of one product draw on the same stock: together they must not pass
// against a balance that covers each alone.
const stockView = (await call('GET', '/api/inventory/stock', { cookie: shane })).data;
let pick = null;
for (const m of stockView.stock) {
  for (const w of stockView.warehouses) if (!pick && m.byWarehouse[w.id] >= 2) pick = { m, w, qty: m.byWarehouse[w.id] };
}
assert.ok(pick, 'the demo data has stock to draw on');
const sixtyPercent = Math.round(pick.qty * 0.6 * 10) / 10;
const customersList = (await call('GET', '/api/customers', { cookie: shane })).data;
const overOrder = await call('POST', '/api/orders', { cookie: shane, body: {
  customer_id: customersList[0].id, warehouse_id: pick.w.id, order_date: '2031-08-01',
  items: [{ mineral_id: pick.m.id, quantity: sixtyPercent, unit_price: 1 }, { mineral_id: pick.m.id, quantity: sixtyPercent, unit_price: 1 }],
} });
assert.equal(overOrder.status, 201, JSON.stringify(overOrder.data));
await call('POST', `/api/orders/${overOrder.data.id}/confirm`, { cookie: shane });
const overFulfil = await call('POST', `/api/orders/${overOrder.data.id}/fulfill`, { cookie: shane });
assert.equal(overFulfil.status, 409, 'two lines of one product cannot take more than is in stock');
const pickAfter = (await call('GET', '/api/inventory/stock', { cookie: shane })).data.stock.find((m) => m.id === pick.m.id);
assert.equal(pickAfter.byWarehouse[pick.w.id], pick.qty, 'and nothing left the warehouse');

// A payment and the invoice status it causes are written together.
const payInv = await call('POST', '/api/invoices', { cookie: shane, body: {
  customer_id: customersList[0].id, issue_date: '2031-08-01', items: [{ description: 'Pallet', quantity: 2, unit_price: 100 }],
} });
assert.equal(payInv.status, 201, JSON.stringify(payInv.data));
const payment = await call('POST', `/api/invoices/${payInv.data.id}/payments`, { cookie: shane, body: { date: '2031-08-02', amount: 50 } });
assert.equal(payment.status, 201, JSON.stringify(payment.data));
assert.equal(payment.data.status, 'partial');
const paidOff = await call('POST', `/api/invoices/${payInv.data.id}/payments`, { cookie: shane, body: { date: '2031-08-03', amount: 150 } });
assert.equal(paidOff.data.status, 'paid');
const payments = raw.prepare('SELECT id FROM payments WHERE invoice_id = ? ORDER BY id').all(payInv.data.id);
assert.equal((await call('DELETE', `/api/invoices/${payInv.data.id}/payments/${payments[1].id}`, { cookie: shane })).status, 200);
assert.equal(raw.prepare('SELECT status FROM invoices WHERE id = ?').get(payInv.data.id).status, 'partial', 'deleting a payment re-rates the invoice');

// WP-4a: money to the cent, the payments race, every line in one batch.
{
  const cust = customersList[0].id;
  const mk = (items) => call('POST', '/api/invoices', { cookie: shane, body: { customer_id: cust, issue_date: '2031-08-01', items } });
  const payOn = (id, amount) => call('POST', `/api/invoices/${id}/payments`, { cookie: shane, body: { date: '2031-08-02', amount } });
  // 21.35 t × $42.15 is $899.9025 unrounded. The PDF prints $899.90, and
  // paying that settles the invoice (it used to stay partial for ever).
  const cents = await mk([{ description: 'Bulk', quantity: 21.35, unit_price: 42.15 }]);
  assert.equal(cents.status, 201, JSON.stringify(cents.data));
  assert.equal(cents.data.total, 899.9, 'the total is the sum of the lines rounded to the cent');
  assert.equal((await call('GET', `/api/documents/invoice-data/${cents.data.id}`, { cookie: shane })).data.total, 899.9, 'the PDF prints the same figure');
  const settled = await payOn(cents.data.id, 899.9);
  assert.equal(settled.status, 201, JSON.stringify(settled.data));
  assert.equal(settled.data.status, 'paid', 'paying the printed total pays the invoice');
  const over = await payOn(cents.data.id, 0.01);
  assert.equal(over.status, 409, JSON.stringify(over.data));
  assert.match(over.data.error, /\(\$0\.00\)/, 'the message shows the rounded outstanding amount');
  // 22.675 t × $45 is $1,020.375: printed $1,020.38, accepted and paid.
  const half = await mk([{ description: 'Bulk', quantity: 22.675, unit_price: 45 }]);
  assert.equal(half.data.total, 1020.38);
  const halfPaid = await payOn(half.data.id, 1020.38);
  assert.equal(halfPaid.status, 201, JSON.stringify(halfPaid.data));
  assert.equal(halfPaid.data.status, 'paid');
  assert.equal((await call('GET', `/api/invoices/${half.data.id}`, { cookie: shane })).data.paid, 1020.38);
  // 30.25 t × $202.42 is 6123.205 in the maths, 6123.204999… as a double:
  // SQL rounds it to 6123.20 and so must every figure the customer sees
  // (Math.round(x * 100) / 100 said 6123.21, a cent the ledger never asked for).
  const edge = await mk([{ description: 'Bulk', quantity: 30.25, unit_price: 202.42 }]);
  assert.equal(edge.data.total, 6123.2);
  const edgeData = (await call('GET', `/api/documents/invoice-data/${edge.data.id}`, { cookie: shane })).data;
  assert.equal(edgeData.total, 6123.2, 'the PDF prints the ledger’s figure');
  assert.equal(edgeData.lines[0].amount, 6123.2);
  assert.equal((await call('GET', `/api/invoices/${edge.data.id}`, { cookie: shane })).data.items[0].amount, 6123.2, 'and so does the screen');
  const edgePaid = await payOn(edge.data.id, 6123.2);
  assert.equal(edgePaid.status, 201, JSON.stringify(edgePaid.data));
  assert.equal(edgePaid.data.status, 'paid');
  // A payment is kept to the cent.
  const fine = await mk([{ description: 'Bulk', quantity: 1, unit_price: 100 }]);
  const odd = await payOn(fine.data.id, 40.004);
  assert.equal(odd.status, 201, JSON.stringify(odd.data));
  assert.equal(raw.prepare('SELECT amount FROM payments WHERE invoice_id = ?').get(fine.data.id).amount, 40);
  // An invoice for nothing is refused: it could never be paid. On every way
  // of raising one, the quote path included.
  const nothing = await mk([{ description: 'Goodwill', quantity: 1, unit_price: 0 }]);
  assert.equal(nothing.status, 400, JSON.stringify(nothing.data));
  assert.match(nothing.data.error, /more than \$0\.00/);
  const freeQuote = await call('POST', '/api/documents', { cookie: shane, body: {
    doc_type: 'quote', title: 'Goodwill quote', linked_type: 'customer', linked_id: cust,
    payload: { customerId: cust, customer: { name: 'GEO', address: [] }, issueDate: '2031-08-01', validUntil: '2031-09-01', terms: 'Net 30',
      lines: [{ description: 'Goodwill', quantity: 1, unit: 't', unitPrice: 0, amount: 0 }], subtotal: 0, total: 0, currency: 'USD' },
  } });
  assert.equal(freeQuote.status, 200, JSON.stringify(freeQuote.data));
  assert.equal((await call('POST', `/api/documents/${freeQuote.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } })).status, 200);
  const freeInv = await call('POST', `/api/documents/${freeQuote.data.id}/convert`, { cookie: shane, body: { issue_date: '2031-08-01' } });
  assert.equal(freeInv.status, 400, JSON.stringify(freeInv.data));
  assert.match(freeInv.data.error, /more than \$0\.00/);
  // Two people record the same $5,000 wire at the same moment: one gets in.
  const five = await mk([{ description: 'Bulk', quantity: 1, unit_price: 5000 }]);
  const [r1, r2] = await Promise.all([payOn(five.data.id, 5000), payOn(five.data.id, 5000)]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409], `${r1.status} / ${r2.status}: ${JSON.stringify(r1.data)} ${JSON.stringify(r2.data)}`);
  assert.equal(raw.prepare('SELECT COUNT(*) c FROM payments WHERE invoice_id = ?').get(five.data.id).c, 1, 'one payment, not two');
  assert.equal(raw.prepare('SELECT status FROM invoices WHERE id = ?').get(five.data.id).status, 'paid');
  // On this shim the two requests serialise, so the 409 above comes from the
  // route's pre-check. The guard that matters on D1 is the insert's own WHERE:
  // call the service past the pre-check, on the invoice just settled.
  {
    const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
    const svc = await import(path.join(workerDir, 'src/services.js'));
    await assert.rejects(
      runWithEnv(env, () => svc.addPayment(five.data.id, { date: '2031-08-02', amount: 5000 })),
      (e) => e.status === 409 && /outstanding balance \(\$0\.00\)/.test(e.message),
      'the conditional insert refuses what the pre-check did not see'
    );
    assert.equal(raw.prepare('SELECT COUNT(*) c FROM payments WHERE invoice_id = ?').get(five.data.id).c, 1, 'still one payment');
    // A void invoice takes nothing either, whatever a caller read before.
    const dead = await mk([{ description: 'Bulk', quantity: 1, unit_price: 10 }]);
    raw.prepare(`UPDATE invoices SET status = 'void' WHERE id = ?`).run(dead.data.id);
    await assert.rejects(runWithEnv(env, () => svc.addPayment(dead.data.id, { date: '2031-08-02', amount: 10 })), (e) => e.status === 409);
    assert.equal(raw.prepare('SELECT COUNT(*) c FROM payments WHERE invoice_id = ?').get(dead.data.id).c, 0);
  }
  // A 60-line invoice costs the same few queries as a one-line one, and lands whole, in order.
  const sixty = await mk(Array.from({ length: 60 }, (_, i) => ({ description: `Line ${i + 1}`, quantity: i + 1, unit_price: 1.5 })));
  assert.equal(sixty.status, 201, JSON.stringify(sixty.data));
  assert.ok(sixty.queries <= 45, `a 60-line invoice took ${sixty.queries} queries; the Free plan allows 50`);
  const sixtyRows = raw.prepare('SELECT description, quantity, unit_price FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(sixty.data.id);
  assert.equal(sixtyRows.length, 60);
  assert.equal(sixtyRows[59].description, 'Line 60', 'in the order given');
  assert.equal(sixtyRows[59].quantity, 60);
  assert.equal(sixty.data.total, 2745, '60 × 61 / 2 × $1.50');
  assert.equal((await mk(Array.from({ length: 201 }, () => ({ description: 'x', quantity: 1, unit_price: 1 })))).status, 400, 'a cap on lines');
  // Migration 0004 re-rates an invoice the old rule left partial, leaves a void
  // one alone, and changes nothing when run again.
  const stuckId = Number(raw.prepare(`INSERT INTO invoices (invoice_number, customer_id, site_code, issue_date, status) VALUES ('INV-2019-9999', ?, 'CA-STK-01', '2019-01-01', 'partial')`).run(cust).lastInsertRowid);
  raw.prepare('INSERT INTO invoice_items (invoice_id, description, quantity, unit_price) VALUES (?, ?, ?, ?)').run(stuckId, 'Bulk', 21.35, 42.15);
  raw.prepare(`INSERT INTO payments (invoice_id, date, amount) VALUES (?, '2019-01-02', 899.9)`).run(stuckId);
  const voidId = Number(raw.prepare(`INSERT INTO invoices (invoice_number, customer_id, site_code, issue_date, status) VALUES ('INV-2019-9998', ?, 'CA-STK-01', '2019-01-01', 'void')`).run(cust).lastInsertRowid);
  const { readFileSync } = await import('node:fs');
  const migration = readFileSync(path.join(workerDir, 'migrations/0004_invoice_status_to_the_cent.sql'), 'utf8');
  raw.exec(migration);
  assert.equal(raw.prepare('SELECT status FROM invoices WHERE id = ?').get(stuckId).status, 'paid', 'the migration re-rates what the old rule left partial');
  assert.equal(raw.prepare('SELECT status FROM invoices WHERE id = ?').get(voidId).status, 'void', 'a void invoice keeps its status');
  const statuses = () => raw.prepare('SELECT id, status FROM invoices ORDER BY id').all().map((r) => `${r.id}:${r.status}`).join(',');
  const once = statuses();
  raw.exec(migration);
  assert.equal(statuses(), once, 'running it again changes nothing');
}

// WP-4b: one quote, one invoice; void together; no hard delete, no reused numbers.
{
  const cust = customersList[0].id;
  const quoteFor = async (title, unitPrice = 250) => {
    const q = await call('POST', '/api/documents', { cookie: shane, body: {
      doc_type: 'quote', title, linked_type: 'customer', linked_id: cust, site_code: 'CA-STK-01',
      payload: { customerId: cust, customer: { name: 'GEO', address: [] }, issueDate: '2031-08-01', validUntil: '2031-09-01', terms: 'Net 30',
        lines: [{ description: 'Bulk', quantity: 4, unit: 't', unitPrice, amount: 4 * unitPrice }], subtotal: 4 * unitPrice, total: 4 * unitPrice, currency: 'USD' },
    } });
    assert.equal(q.status, 200, JSON.stringify(q.data));
    assert.equal((await call('POST', `/api/documents/${q.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } })).status, 200);
    return q.data;
  };
  const convert = (id) => call('POST', `/api/documents/${id}/convert`, { cookie: shane, body: { issue_date: '2031-08-02' } });

  // A failure after the invoice insert leaves no orphan: the invoice, its lines
  // and its register row are one batch.
  const q1 = await quoteFor('One batch');
  const invoicesBefore = raw.prepare('SELECT COUNT(*) c FROM invoices').get().c;
  failBatchAt = 2;
  const broken = await convert(q1.id);
  failBatchAt = null;
  assert.equal(broken.status, 500, JSON.stringify(broken.data));
  assert.equal(raw.prepare('SELECT COUNT(*) c FROM invoices').get().c, invoicesBefore, 'no invoice without its document');
  assert.equal(raw.prepare('SELECT COUNT(*) c FROM invoices WHERE quote_document_id = ?').get(q1.id).c, 0);
  const first = await convert(q1.id);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.document.status, 'draft');
  assert.equal(first.data.document.linked_id, first.data.invoice_id, 'the register row points at the invoice');
  assert.equal(raw.prepare('SELECT COUNT(*) c FROM invoice_items WHERE invoice_id = ?').get(first.data.invoice_id).c, 1);
  // The quote converts exactly once, whatever happens to the document.
  const again = await convert(q1.id);
  assert.equal(again.status, 409, JSON.stringify(again.data));
  assert.match(again.data.error, new RegExp(first.data.invoice_number));
  raw.prepare(`UPDATE documents SET status = 'void' WHERE id = ?`).run(first.data.document.id);
  assert.equal((await convert(q1.id)).status, 409, 'voiding the converted invoice’s document does not make the quote convertible again');
  assert.equal((await call('GET', '/api/documents', { cookie: shane })).data.find((d) => d.id === q1.id).converted_to_number, first.data.invoice_number, 'and the list still says invoiced');
  raw.prepare(`UPDATE documents SET status = 'draft' WHERE id = ?`).run(first.data.document.id);
  assert.throws(
    () => raw.prepare(`INSERT INTO invoices (invoice_number, customer_id, site_code, issue_date, quote_document_id) VALUES ('INV-2031-9999', ?, 'CA-STK-01', '2031-08-02', ?)`).run(cust, q1.id),
    /UNIQUE constraint failed/, 'the database itself refuses a second live invoice for one quote'
  );

  // Voiding an invoice voids its issued document with it; nothing is made,
  // issued or emailed for a void invoice; the document alone cannot be voided.
  const issued = await call('POST', `/api/documents/${first.data.document.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  assert.equal(issued.data.doc_number, first.data.invoice_number);
  const docAlone = await call('POST', `/api/documents/${first.data.document.id}/void`, { cookie: shane, body: { reason: 'Superseded' } });
  assert.equal(docAlone.status, 409, JSON.stringify(docAlone.data));
  assert.match(docAlone.data.error, /Void the invoice itself/);
  assert.equal(raw.prepare('SELECT status FROM documents WHERE id = ?').get(first.data.document.id).status, 'issued');
  assert.equal((await call('DELETE', `/api/invoices/${first.data.invoice_id}`, { cookie: shane })).status, 403, 'a manager voids; only an admin deletes');
  const voided = await call('POST', `/api/invoices/${first.data.invoice_id}/void`, { cookie: shane });
  assert.equal(voided.status, 200, JSON.stringify(voided.data));
  assert.equal(voided.data.status, 'void');
  const voidedDoc = raw.prepare('SELECT status, voided_by, void_reason FROM documents WHERE id = ?').get(first.data.document.id);
  assert.equal(voidedDoc.status, 'void', 'the PDF goes with the invoice');
  assert.equal(voidedDoc.voided_by, 4);
  assert.match(voidedDoc.void_reason, new RegExp(`${first.data.invoice_number} voided in Sales`));
  assert.equal((await call('POST', `/api/documents/${first.data.document.id}/email`, { cookie: shane, body: { to: 'buyer@geo.example', subject: 'Invoice', message: 'x' } })).status, 409);
  const noDoc = await call('POST', '/api/documents', { cookie: shane, body: { doc_type: 'invoice', title: 'Again', linked_type: 'invoice', linked_id: first.data.invoice_id } });
  assert.equal(noDoc.status, 409, JSON.stringify(noDoc.data));
  assert.match(noDoc.data.error, /This invoice is void/);
  assert.equal((await call('POST', `/api/invoices/${first.data.invoice_id}/void`, { cookie: shane })).status, 409, 'already void');
  // A draft made before the void cannot be issued afterwards.
  const q2 = await quoteFor('Draft then void');
  const second = await convert(q2.id);
  assert.equal(second.status, 200, JSON.stringify(second.data));
  assert.equal((await call('POST', `/api/invoices/${second.data.invoice_id}/void`, { cookie: shane })).status, 200);
  assert.equal(raw.prepare('SELECT status FROM documents WHERE id = ?').get(second.data.document.id).status, 'void', 'a draft of a void invoice is void too — it could never be issued');
  raw.prepare(`UPDATE documents SET status = 'draft', voided_at = NULL, voided_by = NULL, void_reason = NULL WHERE id = ?`).run(second.data.document.id);
  const lateIssue = await call('POST', `/api/documents/${second.data.document.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
  assert.equal(lateIssue.status, 409, JSON.stringify(lateIssue.data));
  assert.match(lateIssue.data.error, /This invoice is void/, 'and even a draft that somehow survived cannot be issued');
  raw.prepare(`UPDATE documents SET status = 'void' WHERE id = ?`).run(second.data.document.id);
  // A void quote-invoice frees the quote: it can be raised again, with a new number.
  const third = await convert(q2.id);
  assert.equal(third.status, 200, 'a voided invoice no longer holds the quote');
  assert.notEqual(third.data.invoice_number, second.data.invoice_number, 'and never with the voided number');

  // Numbers are never reused: after a void, the next invoice takes a new
  // number; a deleted expense or sample does not hand its number on.
  const last = await call('POST', '/api/invoices', { cookie: shane, body: { customer_id: cust, issue_date: '2031-08-03', items: [{ description: 'Bulk', quantity: 1, unit_price: 10 }] } });
  assert.equal(last.status, 201, JSON.stringify(last.data));
  assert.equal((await call('POST', `/api/invoices/${last.data.id}/void`, { cookie: shane })).status, 200);
  const next = await call('POST', '/api/invoices', { cookie: shane, body: { customer_id: cust, issue_date: '2031-08-03', items: [{ description: 'Bulk', quantity: 1, unit_price: 10 }] } });
  assert.notEqual(next.data.invoice_number, last.data.invoice_number, 'a voided number is not handed out again');
  assert.equal(Number(next.data.invoice_number.slice(-4)), Number(last.data.invoice_number.slice(-4)) + 1);
  const [twinA, twinB] = await Promise.all([
    call('POST', '/api/invoices', { cookie: shane, body: { customer_id: cust, issue_date: '2031-08-03', items: [{ description: 'Bulk', quantity: 1, unit_price: 10 }] } }),
    call('POST', '/api/invoices', { cookie: shane, body: { customer_id: cust, issue_date: '2031-08-03', items: [{ description: 'Bulk', quantity: 1, unit_price: 10 }] } }),
  ]);
  assert.equal(twinA.status, 201); assert.equal(twinB.status, 201);
  assert.notEqual(twinA.data.invoice_number, twinB.data.invoice_number, 'two at once get two numbers');
  const exp1 = await call('POST', '/api/expenses', { cookie: shane, body: { date: '2031-08-03', vendor: 'Gone', category: 'Other Operating', amount: 5, purpose: 'x', site_code: 'CA-STK-01' } });
  assert.equal(exp1.status, 201, JSON.stringify(exp1.data));
  assert.equal((await call('DELETE', `/api/expenses/${exp1.data.id}`, { cookie: shane })).status, 200);
  const exp2 = await call('POST', '/api/expenses', { cookie: shane, body: { date: '2031-08-03', vendor: 'Next', category: 'Other Operating', amount: 5, purpose: 'x', site_code: 'CA-STK-01' } });
  assert.notEqual(exp2.data.expense_number, exp1.data.expense_number, 'a deleted expense does not hand its number on');
  const smp1 = await call('POST', '/api/samples', { cookie: andrew, body: { customer_id: cust, mineral_id: bulk.id, quantity_lb: 5, purpose: 'Trial' } });
  assert.equal(smp1.status, 201, JSON.stringify(smp1.data));
  assert.equal((await call('DELETE', `/api/samples/${smp1.data.id}`, { cookie: adminC })).status, 200);
  const smp2 = await call('POST', '/api/samples', { cookie: andrew, body: { customer_id: cust, mineral_id: bulk.id, quantity_lb: 5, purpose: 'Trial' } });
  assert.notEqual(smp2.data.sample_no, smp1.data.sample_no, 'a deleted sample does not hand its number on');
  assert.ok(raw.prepare(`SELECT next_seq FROM doc_sequences WHERE doc_type = 'sample:CA-STK-01' AND year = 0`).get().next_seq > 1, 'the counter is kept');
  // A counter row behind the table (the priming snapshot, or an older Worker
  // during a rollback) never hands out a number at or below the highest in
  // use: a gap below it was somebody's once.
  raw.prepare(`UPDATE doc_sequences SET next_seq = 1 WHERE doc_type = 'invoice' AND year = 2031`).run();
  const highest = raw.prepare(`SELECT MAX(CAST(substr(invoice_number, -4) AS INTEGER)) AS n FROM invoices WHERE invoice_number LIKE 'INV-2031-%'`).get().n;
  const afterStale = await call('POST', '/api/invoices', { cookie: shane, body: { customer_id: cust, issue_date: '2031-08-04', items: [{ description: 'Bulk', quantity: 1, unit_price: 10 }] } });
  assert.equal(afterStale.status, 201, JSON.stringify(afterStale.data));
  assert.equal(afterStale.data.invoice_number, `INV-2031-${String(highest + 1).padStart(4, '0')}`, 'a stale counter is lifted past the highest number in use');
  assert.ok(afterStale.queries <= 45, `a stale counter cost ${afterStale.queries} queries`);
  assert.equal(raw.prepare(`SELECT next_seq FROM doc_sequences WHERE doc_type = 'invoice' AND year = 2031`).get().next_seq, highest + 2);
  // The number retry is for number collisions only: any other UNIQUE failure
  // is the caller's to explain, not something to try three more times.
  {
    const svc = await import(path.join(workerDir, 'src/services.js'));
    let tries = 0;
    await assert.rejects(svc.withDocNumberRetry(async () => { tries++; throw new Error('UNIQUE constraint failed: invoices.quote_document_id'); }), /quote_document_id/);
    assert.equal(tries, 1, 'one invoice per quote is not retried');
    tries = 0;
    await assert.rejects(svc.withDocNumberRetry(async () => { tries++; throw new Error('D1_ERROR: UNIQUE constraint failed: invoices.invoice_number: SQLITE_CONSTRAINT'); }));
    assert.equal(tries, 4, 'a number collision is retried three times');
  }
  // Voiding any other document still takes, and keeps, the reason typed.
  const q3 = await quoteFor('Voided with a reason');
  const withReason = await call('POST', `/api/documents/${q3.id}/void`, { cookie: shane, body: { reason: 'Superseded' } });
  assert.equal(withReason.status, 200, JSON.stringify(withReason.data));
  assert.equal(withReason.data.status, 'void');
  assert.equal(withReason.data.void_reason, 'Superseded');
  // An invoice voided before this change left its issued PDF live. It cannot
  // be reissued now, and migration 0005 voids it, once, safely twice.
  raw.prepare(`UPDATE documents SET status = 'issued', voided_at = NULL, voided_by = NULL, void_reason = NULL WHERE id = ?`).run(first.data.document.id);
  const legacyRevise = await call('POST', `/api/documents/${first.data.document.id}/revise`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf', note: 'again' } });
  assert.equal(legacyRevise.status, 409, JSON.stringify(legacyRevise.data));
  assert.match(legacyRevise.data.error, /This invoice is void/);
  const { readFileSync: readSql } = await import('node:fs');
  const migration5 = readSql(path.join(workerDir, 'migrations/0005_void_documents_of_void_invoices.sql'), 'utf8');
  const docStatuses = () => raw.prepare('SELECT id, status, void_reason FROM documents ORDER BY id').all().map((r) => `${r.id}:${r.status}:${r.void_reason || ''}`).join(',');
  raw.exec(migration5);
  const legacyDoc = raw.prepare('SELECT status, void_reason FROM documents WHERE id = ?').get(first.data.document.id);
  assert.equal(legacyDoc.status, 'void', 'the migration voids the document of a void invoice');
  assert.match(legacyDoc.void_reason, /before its documents went with it/);
  const afterOnce = docStatuses();
  raw.exec(migration5);
  assert.equal(docStatuses(), afterOnce, 'running it again changes nothing');
  assert.equal(raw.prepare(`SELECT status FROM documents WHERE id = ?`).get(q3.id).status, 'void', 'and it leaves other documents alone');
}

// A vault upload that fails leaves no issued document without a file.
const docsBefore = raw.prepare('SELECT COUNT(*) c FROM documents').get().c;
vaultDown = true;
const lostUpload = await call('POST', '/api/documents/upload', { cookie: shane, body: { title: 'Lab COA', file_base64: FAKE_PDF, file_format: 'pdf' } });
vaultDown = false;
assert.equal(lostUpload.status, 500);
assert.equal(raw.prepare('SELECT COUNT(*) c FROM documents').get().c, docsBefore, 'the failed upload left no register row behind');

// ---- Query budget: D1 allows 50 queries per request on the Free plan --------
// A month's expense list once cost five or six queries per row and failed on
// D1 past about ten expenses. Fill one month well past that — with
// related series from repeat vendors — and hold every read the
// app makes under the cap.
const busyMonth = '2031-07';
const categories = ['Other Operating', 'Processing Supplies', 'Marketing', 'Travel & Entertainment'];
for (let i = 0; i < 30; i++) {
  const r = await call('POST', '/api/expenses', { cookie: i % 2 ? andrew : shane, body: {
    date: `${busyMonth}-${String(1 + (i % 27)).padStart(2, '0')}`, vendor: `Vendor ${i % 6}`,
    category: categories[i % categories.length], amount: 120 + i * 180, purpose: 'Volume check', site_code: 'CA-STK-01',
  } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
}
const QUERY_BUDGET = 45; // a margin under the cap
const reads = [
  '/api/auth/me', '/api/dashboard', `/api/expenses?month=${busyMonth}&site=CA-STK-01`, `/api/expenses?month=${busyMonth}`,
  '/api/expenses?status=draft', `/api/budgets?month=${busyMonth}&site=CA-STK-01`,
  '/api/plan/sites', '/api/plan/CA-STK-01', '/api/plan/CA-STK-01/actual', '/api/plan/CA-STK-01/actual?months=24',
  `/api/plan/CA-STK-01/payment-schedule.csv?month=${busyMonth}`, `/api/plan/CA-STK-01/payment-schedule.xlsx?month=${busyMonth}`,
  `/api/backup/quickbooks/expenses.csv?month=${busyMonth}`, `/api/backup/quickbooks/bank.csv?month=${busyMonth}`,
  '/api/backup/quickbooks/invoices.csv', '/api/backup/quickbooks/payments.csv', '/api/backup?part=0', '/api/backup?part=1',
  '/api/samples', '/api/samples/metrics', '/api/documents', '/api/documents?status=pending_approval', '/api/documents/brand',
  '/api/inventory/stock', '/api/inventory/movements', '/api/production', '/api/orders', '/api/invoices', '/api/shipments',
  '/api/customers', '/api/minerals', '/api/warehouses', '/api/sites', '/api/equipment', '/api/users', '/api/brand',
  '/api/locker/domains', '/api/locker/links', '/api/marketing/web-reports', '/api/marketing/campaigns',
  '/api/marketing/ad-results', '/api/marketing/approved-ad-spend',
];
for (const url of reads) {
  const r = await call('GET', url, { cookie: adminC });
  assert.equal(r.status, 200, `${url} → ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  assert.ok(r.queries <= QUERY_BUDGET, `${url} made ${r.queries} D1 queries; the Free plan allows 50`);
}

// The list reads its rows' rules in a batch; each row must still say exactly
// what the one-expense rules say about it.
const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
const svcModule = await import(path.join(workerDir, 'src/services.js'));
const listed = (await call('GET', `/api/expenses?month=${busyMonth}`, { cookie: adminC })).data;
assert.ok(listed.length >= 30);
assert.ok(listed.some((e) => e.requirement?.series), 'the month includes a related series');
for (const row of listed) {
  const one = await runWithEnv(env, async () => ({
    requirement: row.status === 'draft' ? null : await svcModule.effectiveRequirement(row),
    escalation: await svcModule.escalationState(row),
  }));
  // (compared as JSON: node:sqlite rows carry a null prototype, D1's do not)
  assert.deepEqual(row.requirement, JSON.parse(JSON.stringify(one.requirement)), `${row.expense_number}: the list's tier matches the one-row rule`);
  assert.equal(row.escalated, one.escalation.escalated, `${row.expense_number}: escalation matches`);
}

// ---- Hardening ----------------------------------------------------------------
const rawFetch = (method, urlPath, headers = {}, body) => worker.fetch(
  new Request(`https://aragocor.test${urlPath}`, { method, headers, body }), env, {}
);
// The sign-in back-off counts in D1 (instances do not share memory) and on the
// name the lookup uses, so padding or capitals do not buy fresh attempts.
const guesser = { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.9' };
for (let i = 0; i < 8; i++) {
  const r = await rawFetch('POST', '/api/auth/login', guesser, JSON.stringify({ username: 'andrew', password: `guess-${i}` }));
  assert.equal(r.status, 401);
}
for (const variant of [' andrew', 'ANDREW\t', 'Andrew ']) {
  const r = await rawFetch('POST', '/api/auth/login', guesser, JSON.stringify({ username: variant, password: 'andrew123' }));
  assert.equal(r.status, 429, `"${variant}" is the same account`);
}
assert.equal(raw.prepare(`SELECT count FROM login_attempts WHERE key = '203.0.113.9|andrew'`).get().count, 8, 'counted in the database');
const elsewhere = await rawFetch('POST', '/api/auth/login', { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.7' },
  JSON.stringify({ username: 'andrew', password: 'andrew123' }));
assert.equal(elsewhere.status, 200, 'a guesser elsewhere does not lock the owner out');

// WP-6: the account counter across addresses; IPv6 by its /64; the hourly
// prune; an unknown name costs the same; the password rules; the rehash.
{
  const attempt = (ip, username, password) => rawFetch('POST', '/api/auth/login', { 'Content-Type': 'application/json', 'cf-connecting-ip': ip }, JSON.stringify({ username, password }));
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const { morningJob } = await import(path.join(workerDir, 'src/morning.js'));
  // Rotating addresses buys nothing: twenty failures on one account from twenty addresses lock the account for an hour.
  for (let i = 0; i < 20; i++) assert.equal((await attempt(`198.51.100.${10 + i}`, 'nick', `guess-${i}`)).status, 401);
  const locked = await attempt('203.0.113.200', 'nick', 'nick123');
  assert.equal(locked.status, 429);
  assert.match((await locked.json()).error, /Too many attempts on this account. Try again in an hour or ask an admin/);
  assert.equal(raw.prepare(`SELECT count FROM login_attempts WHERE key = 'user|nick'`).get().count, 20, 'counted per account');
  // The hourly job prunes what no window counts any more; the account is free again.
  raw.prepare(`UPDATE login_attempts SET first_at = ? WHERE key = 'user|nick'`).run(Date.now() - 2 * 3600 * 1000);
  queries = 0;
  await runWithEnv(env, () => morningJob(3));
  assert.ok(queries <= QUERY_BUDGET, `the first hourly run, which adds a file to Assets (item 29), took ${queries} queries`);
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM login_attempts WHERE key = 'user|nick'`).get().c, 0, 'pruned by the hourly job, not on every failure');
  assert.equal((await attempt('203.0.113.200', 'nick', 'nick123')).status, 200);
  // One machine has billions of IPv6 addresses: its /64 is one address here.
  for (let i = 0; i < 8; i++) assert.equal((await attempt(`2001:db8:1:2:${i}:abcd:1:1`, 'shane', 'wrong-password')).status, 401);
  assert.equal((await attempt('2001:DB8:1:2::9999', 'shane', 'shane123')).status, 429, 'the same /64, however written');
  assert.equal(raw.prepare(`SELECT count FROM login_attempts WHERE key = '2001:db8:1:2::/64|shane'`).get().count, 8);
  assert.equal((await attempt('2001:db8:1:3::1', 'shane', 'shane123')).status, 200, 'a different /64 is a different address');
  // An unknown name gets the same answer as a wrong password, for the same
  // PBKDF2 work: counted by watching WebCrypto's deriveBits.
  const realDerive = SubtleCrypto.prototype.deriveBits;
  let derived = [];
  SubtleCrypto.prototype.deriveBits = function (algorithm, ...rest) { derived.push(algorithm.iterations); return realDerive.call(this, algorithm, ...rest); };
  const rounds = async (fn) => { derived = []; await fn(); return derived.reduce((a, b) => a + b, 0); };
  let unknown;
  let wrongKnown;
  try {
    assert.equal(await rounds(async () => { unknown = await attempt('203.0.113.201', 'nobody-here', 'whatever-password'); }), 100000, 'an unknown name runs the configured rounds');
    assert.equal(await rounds(async () => { wrongKnown = await attempt('203.0.113.201', 'nick', 'whatever-password'); }), 100000, 'as does a wrong password');
  } finally {
    SubtleCrypto.prototype.deriveBits = realDerive;
  }
  assert.equal(unknown.status, 401);
  assert.equal(wrongKnown.status, 401);
  assert.deepEqual(await unknown.json(), await wrongKnown.json(), 'the same answer');
  // An address sent as IPv6 but holding an IPv4 is that IPv4; a header that is no address counts in one bucket.
  const { addressBucket } = await import(path.join(workerDir, 'src/login-attempts.js'));
  assert.equal(addressBucket('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(addressBucket('user'), 'unknown', 'no header value can pose as the account key');
  // The password rules: 12 characters, not a common one, not the username. Set ones keep working until changed.
  const andrewHash = raw.prepare(`SELECT password_hash FROM users WHERE username = 'andrew'`).get().password_hash;
  const change = (body) => call('POST', '/api/auth/change-password', { cookie: andrew, body });
  assert.match((await change({ current_password: 'andrew123', new_password: 'short-one11' })).data.error, /at least 12 characters/);
  assert.match((await change({ current_password: 'andrew123', new_password: 'Password1234' })).data.error, /common passwords/);
  assert.match((await change({ current_password: 'andrew123', new_password: 'Password2026!' })).data.error, /common passwords/, 'dressed up with a year and a symbol');
  assert.match((await change({ current_password: 'andrew123', new_password: 'p@ssw0rd!!2026' })).data.error, /common passwords/, 'or with @ and 0');
  assert.match((await change({ current_password: 'andrew123', new_password: 'my-Andrew-secret-1' })).data.error, /not contain your username/);
  assert.equal((await change({ current_password: 'andrew123', new_password: 'correct horse battery' })).status, 200);
  assert.equal((await change({ current_password: 'correct horse battery', new_password: 'andrew123' })).status, 400, 'the old 8-character rule is gone');
  raw.prepare(`UPDATE users SET password_hash = ? WHERE username = 'andrew'`).run(andrewHash); // back to the seed password for the rest of the run
  const weak = await call('POST', '/api/users', { cookie: adminC, body: { username: 'temp.user', full_name: 'Temp User', role: 'staff', password: 'temp.user-is-me' } });
  assert.equal(weak.status, 400, JSON.stringify(weak.data));
  assert.match(weak.data.error, /username/);
  const madeUser = await call('POST', '/api/users', { cookie: adminC, body: { username: 'temp.user', full_name: 'Temp User', role: 'staff', password: 'a fine long passphrase' } });
  assert.equal(madeUser.status, 201, JSON.stringify(madeUser.data));
  assert.match((await call('PUT', `/api/users/${madeUser.data.id}/password`, { cookie: adminC, body: { password: 'welcome123' } })).data.error, /at least 12/);
  assert.match((await call('PUT', `/api/users/${madeUser.data.id}/password`, { cookie: adminC, body: { password: 'password1234' } })).data.error, /common passwords/);
  assert.equal((await call('PUT', `/api/users/${madeUser.data.id}/password`, { cookie: adminC, body: { password: 'another fine passphrase' } })).status, 200);
  // Hashes are made with the configured rounds, and an older hash is replaced on the next sign-in.
  assert.match(raw.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(madeUser.data.id).password_hash, /^pbkdf2:100000:/);
  const { pbkdf2Sync, randomBytes } = await import('node:crypto');
  const salt = randomBytes(16);
  const oldHash = `pbkdf2:40000:${salt.toString('hex')}:${pbkdf2Sync('another fine passphrase', salt, 40000, 32, 'sha256').toString('hex')}`;
  raw.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(oldHash, madeUser.data.id);
  SubtleCrypto.prototype.deriveBits = function (algorithm, ...rest) { derived.push(algorithm.iterations); return realDerive.call(this, algorithm, ...rest); };
  try {
    assert.equal(await rounds(async () => { assert.equal((await attempt('203.0.113.203', 'temp.user', 'not the passphrase')).status, 401); }), 100000,
      'a wrong password against a 40,000-round hash is topped up to the configured rounds');
  } finally {
    SubtleCrypto.prototype.deriveBits = realDerive;
  }
  assert.equal((await attempt('203.0.113.202', 'temp.user', 'another fine passphrase')).status, 200, 'an older hash still signs in');
  assert.match(raw.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(madeUser.data.id).password_hash, /^pbkdf2:100000:/, 'and is replaced with the configured rounds');
  assert.equal((await attempt('203.0.113.202', 'temp.user', 'another fine passphrase')).status, 200, 'the new hash works too');
  assert.match(raw.prepare(`SELECT password_hash FROM users WHERE username = 'shane'`).get().password_hash, /^pbkdf2:100000:/, 'the demo hashes were replaced at their first sign-in');
  // "Ask an admin": a reset lets a locked account in at once.
  raw.prepare(`INSERT INTO login_attempts (key, count, first_at) VALUES ('user|temp.user', 20, ?) ON CONFLICT (key) DO UPDATE SET count = 20, first_at = excluded.first_at`).run(Date.now());
  const lockedOut = await attempt('203.0.113.204', 'temp.user', 'another fine passphrase');
  assert.equal(lockedOut.status, 429);
  assert.match((await lockedOut.json()).error, /on this account/, 'the account wait is the one told');
  assert.equal((await call('PUT', `/api/users/${madeUser.data.id}/password`, { cookie: adminC, body: { password: 'a brand new passphrase' } })).status, 200);
  assert.equal((await attempt('203.0.113.204', 'temp.user', 'a brand new passphrase')).status, 200, 'the admin’s reset lifted the lockout');
}

// Item 29 (James, 8 Oct 2026, the Q4 2026 marketing package again: "upload
// into the relevant areas"): its workbook, targets and milestones ride in the
// Worker, and the hourly job (its first run is above) puts them on Assets →
// Files, shelf Marketing, through the vault, one an hour. Once only: a file
// taken off the shelf stays off, and one already added by hand is not added
// twice. A made-up file sent with the code (sendWithCode) tests what the
// package's three cannot: a copy made by hand first, R2 or the admins
// missing, and, further on, the hours that leave a waiting file alone.
const vaultImports = await import(path.join(workerDir, 'src/vault-imports.js'));
let madeUp = 0;
const sendWithCode = () => {
  madeUp += 1;
  const body = Buffer.from(`made,up\n${madeUp},1\n`);
  const f = {
    key: `smoke/made-up-${madeUp}.csv`, filename: `made-up-${madeUp}.csv`, format: 'csv', contentType: 'text/csv',
    size: body.length, title: `Made-up file ${madeUp}`, shelf: 'Smoke', owner: null, tags: null, notes: null, base64: body.toString('base64'),
  };
  vaultImports.IMPORTS.push(f);
  return f;
};
const importRuns = () => raw.prepare(`SELECT COUNT(*) c FROM job_runs WHERE job = 'vault_imports'`).get().c;
const copyWithCode = () => runWithEnv(env, () => vaultImports.copyWaiting());
{
  const { createHash } = await import('node:crypto');
  const sent = vaultImports.IMPORTS;
  assert.deepEqual(sent.map((f) => f.filename), ['AragoCor-Marketing-Budget-2026-10.xlsx', 'targets.csv', 'milestones.csv']);
  for (const f of sent) {
    const bytes = Buffer.from(f.base64, 'base64');
    assert.equal(bytes.length, f.size, f.filename);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), f.sha256, `${f.filename}: the package's file, byte for byte`);
  }
  const ran = raw.prepare(`SELECT ok, message FROM job_runs WHERE job = 'vault_imports'`).all();
  assert.deepEqual(ran.map((r) => ({ ...r })), [{ ok: 1, message: 'AragoCor-Marketing-Budget-2026-10.xlsx added to Marketing; 2 to go' }]);
  // The next two hours do the other two.
  const copy = copyWithCode;
  queries = 0;
  assert.equal(await copy(), 'targets.csv added to Marketing; 1 to go');
  assert.ok(queries <= 15, `a file took ${queries} queries`);
  assert.equal(await copy(), 'milestones.csv added to Marketing');
  const shelf = async () => (await call('GET', '/api/locker/files', { cookie: andrew })).data.filter((f) => f.shelf === 'Marketing');
  const onShelf = await shelf();
  assert.deepEqual(onShelf.map((f) => f.title), ['Q4 2026 marketing budget (workbook)', 'Q4 2026 marketing milestones', 'Q4 2026 marketing targets']);
  const admin = raw.prepare(`SELECT id FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1`).get().id;
  for (const f of sent) {
    const row = onShelf.find((s) => s.title === f.title);
    assert.deepEqual([row.document_status, row.file_format, row.file_size, row.owner, row.tags, row.updated_by], ['issued', f.format, f.size, 'James', f.tags, null]);
    assert.ok(row.notes.includes('Proposed, then approved by James Lerner on 8 Oct 2026.'), `${f.filename}: approved (item 30)`);
    const doc = raw.prepare('SELECT doc_type, title, created_by FROM documents WHERE id = ?').get(row.document_id);
    assert.deepEqual({ ...doc }, { doc_type: 'uploaded', title: f.title, created_by: admin });
    // Documents says nobody added it by hand, beside the admin it names.
    const [version] = (await call('GET', `/api/documents/${row.document_id}/files`, { cookie: andrew })).data;
    assert.deepEqual([version.version, version.filename, version.note], [1, f.filename, `Sent with the code, not added by a person (${f.key})`]);
    // It opens from Documents under its own name, byte for byte, out of R2.
    const res = await rawFetch('GET', `/api/documents/${row.document_id}/file`, { Cookie: andrew });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), f.contentType);
    assert.match(res.headers.get('content-disposition'), new RegExp(`filename="${f.filename}"`));
    assert.equal(createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex'), f.sha256);
    assert.ok(objects.has(`documents/${row.document_id}/v1.${f.format}`), 'under documents/, which the off-site copy takes');
  }
  assert.match(onShelf.find((s) => s.title.includes('workbook')).notes,
    /Proposed, then approved by James Lerner on 8 Oct 2026\. \$3,000 in all: Promote \$900, Make assets \$975, Samples \$300, Tools and subscriptions \$531, Reserve \$294\. By month, before the reserve: Oct \$1,098, Nov \$1,054, Dec \$554/);
  const docCount = () => raw.prepare(`SELECT COUNT(*) c FROM documents`).get().c;
  const docsBefore = docCount();
  assert.equal(await runWithEnv(env, () => vaultImports.hasWaiting()), false);
  assert.equal(await copy(), 'nothing waiting');
  // Taken off the shelf, it stays off; the file stays in Documents.
  const targets = onShelf.find((s) => s.title === 'Q4 2026 marketing targets');
  assert.equal((await call('DELETE', `/api/locker/files/${targets.id}`, { cookie: shane })).status, 200);
  assert.equal(await copy(), 'nothing waiting');
  assert.equal((await shelf()).length, 2);
  // Its own upload with no mark (the Worker stopped between the upload and the
  // shelf): found by its note, and shelved under the package's name; on a
  // shelf, or void, left as it is. Never a second copy.
  const workbook = onShelf.find((s) => s.title.includes('workbook'));
  const milestones = onShelf.find((s) => s.title.includes('milestones'));
  raw.prepare(`UPDATE documents SET status = 'void' WHERE id = ?`).run(milestones.document_id);
  assert.equal((await call('DELETE', `/api/locker/files/${milestones.id}`, { cookie: shane })).status, 200);
  raw.prepare(`DELETE FROM settings WHERE key LIKE 'vault_import:aragocor-marketing-2026-q4/%'`).run();
  assert.equal(await runWithEnv(env, () => vaultImports.hasWaiting()), true);
  assert.equal(await copy(), 'AragoCor-Marketing-Budget-2026-10.xlsx was already on a shelf; 2 to go');
  assert.equal(await copy(), 'targets.csv was already in Documents; put on Marketing; 1 to go');
  assert.equal(await copy(), 'milestones.csv was already in Documents; left as it is');
  assert.equal(docCount(), docsBefore, 'no second copy of any of them');
  assert.deepEqual((await shelf()).map((f) => [f.title, f.document_id]), [
    [workbook.title, workbook.document_id],
    [targets.title, targets.document_id],
  ]);
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM settings WHERE key LIKE 'vault_import:%'`).get().c, 3, 'each marked done');
  assert.equal(await copy(), 'nothing waiting');
  raw.prepare(`UPDATE documents SET status = 'issued' WHERE id = ?`).run(milestones.document_id); // as it was, for what follows

  // Added by hand on Assets before the code came: the same name and size is
  // the same file, left wherever the team put it, on a shelf or taken off one.
  const addByHand = (f, shelfName) => call('POST', '/api/locker/files', { cookie: andrew, body: {
    title: `${f.title}, by hand`, shelf: shelfName, file_base64: f.base64, file_format: f.format, filename: f.filename,
  } });
  const kept = sendWithCode();
  const keptRow = await addByHand(kept, 'Finance & audit');
  assert.equal(keptRow.status, 201, JSON.stringify(keptRow.data));
  const takenOff = sendWithCode();
  const takenOffRow = await addByHand(takenOff, 'Finance & audit');
  assert.equal((await call('DELETE', `/api/locker/files/${takenOffRow.data.id}`, { cookie: shane })).status, 200);
  const handDocs = docCount();
  assert.equal(await copy(), `${kept.filename} was already on a shelf; 1 to go`);
  assert.equal(await copy(), `${takenOff.filename} was already in Documents; left as it is`);
  assert.equal(docCount(), handDocs, 'not added again');
  const shelvedNow = (await call('GET', '/api/locker/files', { cookie: andrew })).data;
  assert.deepEqual(shelvedNow.filter((f) => f.title.startsWith('Made-up')).map((f) => [f.title, f.shelf]),
    [[`${kept.title}, by hand`, 'Finance & audit']], 'the one taken off the shelf stays off');

  // R2 down: the hour fails, and leaves no document, no shelf row and no mark;
  // the next hour adds it. No active admin: nothing is added, and it waits.
  const later = sendWithCode();
  const shelfRows = () => raw.prepare('SELECT COUNT(*) c FROM asset_files').get().c;
  const rowsBefore = shelfRows();
  const docsNow = docCount();
  vaultDown = true;
  try {
    await assert.rejects(copy(), /R2 is unavailable/);
  } finally {
    vaultDown = false;
  }
  assert.deepEqual([docCount(), shelfRows(), await runWithEnv(env, () => vaultImports.hasWaiting())], [docsNow, rowsBefore, true]);
  const admins = raw.prepare(`SELECT id FROM users WHERE role = 'admin' AND active = 1`).all().map((u) => u.id);
  raw.prepare(`UPDATE users SET active = 0 WHERE id IN (${admins.join(', ')})`).run();
  try {
    await assert.rejects(copy(), /there is no active admin/);
  } finally {
    raw.prepare(`UPDATE users SET active = 1 WHERE id IN (${admins.join(', ')})`).run();
  }
  assert.deepEqual([docCount(), shelfRows()], [docsNow, rowsBefore]);
  assert.equal(await copy(), `${later.filename} added to Smoke`);
  assert.equal(await copy(), 'nothing waiting');

  // Migration 0014: the plan and the deck on Assets → Links, once; one the team
  // already listed (another way of writing the address) is not added again.
  const { parseLink } = await import(path.join(workerDir, 'src/validate.js'));
  assert.equal((await call('POST', '/api/locker/links', { cookie: andrew, body: {
    title: 'Our deck', url: 'HTTPS://claude.ai/artifact/Rggb968GE6RTT1CSB1PAnU/', category: 'Sales & bids',
  } })).status, 201);
  const linksBefore = raw.prepare('SELECT COUNT(*) c FROM asset_links').get().c;
  const m14 = fs.readFileSync(path.join(workerDir, 'migrations/0014_q4_marketing_links.sql'), 'utf8');
  raw.exec(m14);
  raw.exec(m14);
  assert.equal(raw.prepare('SELECT COUNT(*) c FROM asset_links').get().c, linksBefore + 1, 'the plan added once; the deck not twice');
  const listed = (await call('GET', '/api/locker/links', { cookie: andrew })).data;
  const plan = listed.find((l) => l.title === 'Q4 2026 marketing plan');
  assert.deepEqual([plan.url, plan.category, plan.owner], ['https://claude.ai/code/artifact/5569e96f-0890-4616-b57b-5bb7f8ed4402', 'Marketing', 'James']);
  assert.equal(parseLink(plan.url).href, plan.url, 'stored as the app stores a link');
  assert.ok(plan.notes.includes('Proposed; not yet approved.'), 'the approval in the package\'s own words');
  assert.deepEqual(listed.filter((l) => /Rggb968GE6RTT1CSB1PAnU/.test(l.url)).map((l) => l.title), ['Our deck'], 'what the team wrote is left alone');
  // The deck as the migration writes it, on a database without the team's.
  raw.prepare(`DELETE FROM asset_links WHERE title = 'Our deck'`).run();
  raw.exec(m14);
  const deck = raw.prepare(`SELECT * FROM asset_links WHERE title = 'Q4 2026 marketing deck'`).get();
  assert.deepEqual([deck.url, deck.category, deck.owner], ['https://claude.ai/artifact/Rggb968GE6RTT1CSB1PAnU', 'Marketing', 'James']);
  assert.ok(deck.notes.includes('Proposed; not yet approved.'));
  assert.equal(parseLink(deck.url).href, deck.url);
}

// Writes come from this app's own pages only, as JSON.
const expenseJson = JSON.stringify({ date: '2031-08-05', vendor: 'Crossing', category: 'Other Operating', amount: 10, purpose: 'x', site_code: 'CA-STK-01' });
const asForm = await rawFetch('POST', '/api/expenses', { Cookie: andrew, 'Content-Type': 'text/plain' }, expenseJson);
assert.equal(asForm.status, 415, 'a form-style body is refused');
// Most buttons post with no body at all (sign out, confirm an order, submit a
// draft). A browser sends those with Content-Length: 0 and no type, which the
// Workers runtime may hand over as an empty body stream rather than none;
// either way it is not a form, and must get through.
const draftOrder = await call('POST', '/api/orders', { cookie: shane, body: {
  customer_id: geo.id, warehouse_id: plant.id, order_date: '2031-08-05', items: [{ mineral_id: bulk.id, quantity: 1, unit_price: 1 }],
} });
const bodyless = await rawFetch('POST', `/api/orders/${draftOrder.data.id}/confirm`,
  { Cookie: shane, 'Content-Length': '0', 'Sec-Fetch-Site': 'same-origin' }, new Uint8Array(0));
assert.equal(bodyless.status, 200, `a bodyless button press gets through (${bodyless.status})`);
const crossSite = await rawFetch('POST', '/api/expenses', { Cookie: andrew, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-site' }, expenseJson);
assert.equal(crossSite.status, 403, 'another site under the same account is refused');
const ownPage = await rawFetch('POST', '/api/expenses', { Cookie: andrew, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, expenseJson);
assert.equal(ownPage.status, 201, 'the app itself is not');
assert.equal(ownPage.headers.get('X-Content-Type-Options'), 'nosniff');
assert.equal(ownPage.headers.get('X-Frame-Options'), 'SAMEORIGIN');
assert.equal(ownPage.headers.get('Cache-Control'), 'no-store');
const storedFile = await rawFetch('GET', `/api/documents/${quoteIssued.data.id}/file`, { Cookie: shane });
assert.equal(storedFile.status, 200);
assert.equal(storedFile.headers.get('X-Content-Type-Options'), 'nosniff', 'stored files are not sniffed into another type');
await storedFile.arrayBuffer();

// An export opened in Excel runs no formula typed into an expense.
const formula = await call('POST', '/api/expenses', { cookie: andrew, body: {
  date: '2031-08-06', vendor: '=HYPERLINK("https://evil.example","Refund")', category: 'Other Operating', amount: 12, purpose: '+cmd', site_code: 'CA-STK-01',
} });
assert.equal(formula.data.status, 'approved', JSON.stringify(formula.data));
const qbRes = await rawFetch('GET', '/api/backup/quickbooks/expenses.csv?month=2031-08', { Cookie: shane });
const qbCsv = await qbRes.text();
assert.ok(qbCsv.includes(`"'=HYPERLINK(""https://evil.example"",""Refund"")"`), 'the formula is neutralised');
assert.ok(qbCsv.includes(",'+cmd,"), 'so is a leading +');
const bankCsv = await (await rawFetch('GET', '/api/backup/quickbooks/bank.csv?month=2031-08', { Cookie: shane })).text();
assert.match(bankCsv, /,-12\.00\r\n/, 'negative amounts stay numbers');

// ---- California dates ---------------------------------------------------------
// The Worker's clock is UTC, which after 4 or 5pm Pacific is already tomorrow.
// Set it to 6:30pm on 28 Feb 2031 in California (1 March in UTC) and the
// business dates must still say the 28th. The Express side pins the helpers
// themselves in server/test/dates.test.js.
{
  const realNow = Date.now;
  let clock = Date.parse('2031-03-01T02:30:00Z');
  Date.now = () => clock;
  try {
    assert.equal(today(), '2031-02-28');
    const lead = await login('shane'); // a session issued on this clock
    const order = await call('POST', '/api/orders', { cookie: lead, body: {
      customer_id: geo.id, warehouse_id: plant.id, order_date: '2031-02-28',
      items: [{ mineral_id: bulk.id, quantity: 1, unit_price: 100 }],
    } });
    assert.equal(order.status, 201, JSON.stringify(order.data));
    await call('POST', `/api/orders/${order.data.id}/confirm`, { cookie: lead });
    const made = await call('POST', `/api/orders/${order.data.id}/invoice`, { cookie: lead, body: { due_days: 30 } });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    const inv = (await call('GET', `/api/invoices/${made.data.invoice_id}`, { cookie: lead })).data;
    assert.equal(inv.issue_date, '2031-02-28', 'an evening invoice is dated today');
    assert.equal(inv.due_date, '2031-03-30', 'and runs from today');

    await call('POST', '/api/locker/domains', { cookie: lead, body: { domain: 'evening-renewal.example', expires_on: '2031-02-28', auto_renew: false } });
    const evening = (await call('GET', '/api/locker/domains', { cookie: lead })).data.find((d) => d.domain === 'evening-renewal.example');
    assert.equal(evening.renewal, 'due', 'expiring today is due, not expired');
    assert.equal(evening.days_left, 0);

    const dash = (await call('GET', '/api/dashboard', { cookie: lead })).data;
    assert.equal(dash.productionByMonth.at(-1).month, '2031-02', 'the dashboard months end at the California month');

    // Overdue on the dashboard is exactly the invoice list's flag.
    for (const [due_date, overdue] of [['2031-02-28', false], ['2031-02-27', true]]) {
      const due = await call('POST', '/api/invoices', { cookie: lead, body: {
        customer_id: geo.id, issue_date: '2031-02-01', due_date,
        items: [{ description: `Due ${due_date}`, quantity: 1, unit_price: 10 }],
      } });
      assert.equal(due.status, 201, JSON.stringify(due.data));
      assert.equal(due.data.overdue, overdue, `an invoice due ${due_date} is ${overdue ? '' : 'not '}overdue tonight`);
    }
    const flagged = (await call('GET', '/api/invoices', { cookie: lead })).data.filter((i) => i.overdue);
    const owing = (await call('GET', '/api/dashboard', { cookie: lead })).data.kpis;
    assert.ok(flagged.length > 0);
    assert.equal(owing.overdueInvoiceCount, flagged.length, 'the dashboard counts overdue invoices as the list flags them');
    assert.ok(Math.abs(owing.overdueInvoiceAmount - flagged.reduce((sum, i) => sum + i.total - i.paid, 0)) < 0.005);

    const { sampleFlags } = await import(path.join(workerDir, 'src/services.js'));
    assert.equal(sampleFlags({ status: 'shipped', shipped_at: '2031-02-20', next_followup_at: '2031-03-01' }, clock).overdue, false,
      'a follow-up due tomorrow is not late tonight');

    const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
    const { allocateDocNumber } = await import(path.join(workerDir, 'src/doc-numbering.js'));
    clock = Date.parse('2031-01-01T03:00:00Z'); // 7pm on New Year's Eve 2030
    assert.match(await runWithEnv(env, () => allocateDocNumber('quote')), /^QTE-2030-\d{4}$/, "a number taken on New Year's Eve is the old year's");
  } finally {
    Date.now = realNow;
  }
}

// ---- Notifications: who hears about what --------------------------------------
// Every sample request so far was raised with nobody listening; add a listener
// and the next one goes to them (logged — the smoke env has no mail key).
{
  const log0 = (await call('GET', '/api/notify/log', { cookie: andrew })).data;
  assert.ok(log0.some((n) => n.event === 'sample.requested' && n.status === 'nobody'), 'requests were raised with nobody listening');
  assert.equal((await call('POST', '/api/notify/recipients', { cookie: andrew, body: { name: 'A', email: 'a@example.com', events: [] } })).status, 403, 'staff cannot add listeners');
  const nickRow = await call('POST', '/api/notify/recipients', { cookie: shane, body: { name: 'Nick', email: 'Nick@Example.com', events: ['sample.requested', 'spend.over', 'nope'] } });
  assert.equal(nickRow.status, 201, JSON.stringify(nickRow.data));
  assert.deepEqual(nickRow.data.events, ['sample.requested', 'spend.over']);
  assert.equal(nickRow.data.email, 'nick@example.com');
  const sN = await call('POST', '/api/samples', { cookie: andrew, body: { customer_id: geo.id, mineral_id: bulk.id, quantity_lb: 900, purpose: 'Notify check' } });
  assert.equal(sN.status, 201, JSON.stringify(sN.data));
  const raised = (await call('GET', '/api/notify/log', { cookie: andrew })).data.find((n) => n.event === 'sample.requested' && n.ref_id === sN.data.id);
  assert.ok(raised, 'the request was raised');
  assert.equal(raised.status, 'logged');
  assert.deepEqual(raised.to_emails, ['nick@example.com']);

  // The spend figure is editable; at or over it, a submission is raised.
  assert.equal((await call('GET', '/api/notify/settings', { cookie: andrew })).data.spend_review_amount, 2500);
  assert.equal((await call('PUT', '/api/notify/settings', { cookie: shane, body: { spend_review_amount: 1000 } })).status, 200);
  const over = await call('POST', '/api/expenses', { cookie: andrew, body: {
    date: '2031-08-20', vendor: 'Expo booth', category: 'Marketing', amount: 1000, purpose: 'Booth at the aquaculture expo', site_code: 'CA-STK-01',
  } });
  assert.equal(over.status, 201, JSON.stringify(over.data));
  const spend = (await call('GET', '/api/notify/log', { cookie: andrew })).data.find((n) => n.event === 'spend.over' && n.ref_id === over.data.id);
  assert.ok(spend && spend.status === 'logged', 'spend at the figure is raised');

  // The sweep raises a request left waiting once, and only once.
  raw.prepare(`UPDATE samples SET created_at = datetime('now', '-2 days') WHERE id = ?`).run(sN.data.id);
  const sweep1 = await call('POST', '/api/notify/sweep', { cookie: shane });
  assert.equal(sweep1.status, 200, JSON.stringify(sweep1.data));
  assert.ok(sweep1.data.some((n) => n.event === 'sample.waiting' && n.ref_id === sN.data.id), 'waiting request raised');
  const sweep2 = await call('POST', '/api/notify/sweep', { cookie: shane });
  assert.ok(!sweep2.data.some((n) => n.event === 'sample.waiting' && n.ref_id === sN.data.id), 'raised once');

  // A test send goes to the one address given.
  const t = await call('POST', '/api/notify/test', { cookie: shane, body: { email: 'me@example.com' } });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.equal(t.data.status, 'logged');
  // The scheduled handler is the same sweep.
  await worker.scheduled({}, env, { waitUntil: (p) => p });
}

// ---- Leads: one list from first contact to customer ----------------------------
{
  const list = (await call('GET', '/api/customers', { cookie: andrew })).data;
  const western = list.find((c) => c.name === 'Western Landscape Supply');
  assert.equal(western.source, 'website', 'the demo lead carries where it came from');
  assert.ok(western.owner_name && western.next_step, 'and who owns it, and what happens next');
  const owners = (await call('GET', '/api/customers/owners', { cookie: andrew })).data;
  const andrewId = owners.find((u) => u.full_name.startsWith('Andrew')).id;
  const made = await call('POST', '/api/customers', { cookie: andrew, body: {
    name: 'Blue Reef Aquatics', email: 'mia@bluereef.example', source: 'trade_show', segment: 'Aquaculture / reef', owner_id: andrewId,
    ask: 'Reef-safe substrate', next_step: 'Send the TDS', next_step_at: '2031-01-10',
  } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  let view = (await call('GET', `/api/customers/${made.data.id}`, { cookie: andrew })).data;
  assert.equal(view.source, 'trade_show');
  assert.equal(view.owner_id, andrewId);
  assert.deepEqual(view.activities, []);
  const note = await call('POST', `/api/customers/${made.data.id}/activities`, { cookie: andrew, body: { kind: 'call', summary: 'Wants a bag first', next_step: 'Ship a bag', next_step_at: '2031-01-15' } });
  assert.equal(note.status, 201, JSON.stringify(note.data));
  view = (await call('GET', `/api/customers/${made.data.id}`, { cookie: andrew })).data;
  assert.equal(view.next_step, 'Ship a bag');
  assert.equal(view.activities[0].kind, 'call');
  assert.equal((await call('DELETE', `/api/customers/${made.data.id}/activities/${note.data.id}`, { cookie: nick })).status, 200, 'a manager removes any entry');
  const closed = await call('POST', `/api/customers/${made.data.id}/close`, { cookie: andrew, body: { reason: 'Freight makes it uneconomic' } });
  assert.equal(closed.data.closed_reason, 'Freight makes it uneconomic');
  assert.equal(closed.data.next_step, null);
  assert.equal((await call('POST', `/api/customers/${made.data.id}/reopen`, { cookie: andrew, body: {} })).data.closed_reason, null);

  // A sample request against a new account is a lead from the request.
  const sLead = await call('POST', '/api/samples', { cookie: andrew, body: {
    new_account: { name: 'Delta Hydroponics' }, mineral_id: bulk.id, quantity_lb: 20, purpose: 'pH buffering', segment: 'aquaculture',
  } });
  assert.equal(sLead.status, 201, JSON.stringify(sLead.data));
  const delta = (await call('GET', '/api/customers', { cookie: andrew })).data.find((c) => c.name === 'Delta Hydroponics');
  assert.equal(delta.source, 'sample_request');
  assert.equal(delta.pipeline_stage, 'sampling');
  const deltaView = (await call('GET', `/api/customers/${delta.id}`, { cookie: andrew })).data;
  assert.match(deltaView.activities[0].summary, /Sample SMP-.* requested: 20 lb/);

  // The website's way in: key required; creates the lead, logs the message, tells the team.
  const { key } = (await call('GET', '/api/notify/inbound', { cookie: shane })).data;
  assert.equal((await call('GET', '/api/notify/inbound', { cookie: andrew })).status, 403);
  const inbound = (body, headers = {}) => worker.fetch(new Request('https://aragocor.test/api/inbound/lead', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site', ...headers }, body: JSON.stringify(body),
  }), env, {});
  assert.equal((await inbound({ company: 'Nope Inc' })).status, 401, 'no key, no lead');
  const first = await inbound({ company: 'Coastal Cement Co', name: 'Lee Park', email: 'lee@coastalcement.example', segment: 'Cement', message: 'Spec and pricing per ton?' }, { 'X-Inbound-Key': key });
  const firstText = await first.text();
  assert.equal(first.status, 201, firstText);
  const madeLead = JSON.parse(firstText);
  const coastal = (await call('GET', `/api/customers/${madeLead.id}`, { cookie: andrew })).data;
  assert.equal(coastal.source, 'website');
  assert.equal(coastal.next_step, 'Reply to their enquiry');
  assert.equal(coastal.contacts[0].name, 'Lee Park');
  assert.equal(coastal.activities[0].kind, 'form');
  const leadRaised = (await call('GET', '/api/notify/log', { cookie: andrew })).data.find((n) => n.event === 'lead.new' && n.ref_id === madeLead.id);
  assert.ok(leadRaised, 'the team is told');
  const again = await inbound({ company: 'coastal cement co', message: 'Following up' }, { 'X-Inbound-Key': key });
  assert.equal(again.status, 200, 'the same company again is not a duplicate');
  const formPost = (query, headers) => worker.fetch(new Request(`https://aragocor.test/api/inbound/lead${query}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'cross-site', ...headers },
    body: new URLSearchParams({ email: 'lee@coastalcement.example', name: 'Lee Park', message: 'Any update?' }).toString(),
  }), env, {});
  assert.equal((await formPost(`?key=${encodeURIComponent(key)}`, {})).status, 401, 'the key in the URL is not a key (WP-5): it would land in logs');
  assert.equal((await inbound({ key, company: 'Body Key Co' })).status, 401, 'nor is one in the body');
  const asForm = await formPost('', { 'X-Inbound-Key': key });
  assert.equal(asForm.status, 200, `form post → ${asForm.status}`);
  assert.equal((await call('GET', `/api/customers/${madeLead.id}`, { cookie: andrew })).data.activities.length, 3, 'a plain form post, matched by email');
  const clicked = await inbound({ company: 'Reef Farms Hawaii', email: 'kai@reeffarms.example', message: 'Bulk quote', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'aquaculture-q4', gclid: 'Cj0KCQjw_smoke_click_1', click_at: new Date(Date.now() - 2 * 864e5).toISOString(), landing_page: '/aragonite-sand' }, { 'X-Inbound-Key': key });
  const reef = (await call('GET', `/api/customers/${JSON.parse(await clicked.text()).id}`, { cookie: andrew })).data;
  assert.equal(reef.source, 'ads', 'an ad click makes a Google Ads lead');
  assert.equal(reef.attribution.gclid, 'Cj0KCQjw_smoke_click_1');
  assert.equal(reef.attribution.utm_campaign, 'aquaculture-q4');
  assert.match(reef.activities[0].summary, /Came from Google Ads — campaign aquaculture-q4, landed on \/aragonite-sand/);
  // WP-5: who an enquiry is, and what it may change.
  {
    const post = (body) => inbound(body, { 'X-Inbound-Key': key });
    const json = async (r) => JSON.parse(await r.text());
    const view = async (id) => (await call('GET', `/api/customers/${id}`, { cookie: andrew })).data;
    const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
    // Two Gmail enquiries, one from an ad click: two companies named after the people, each with its own click.
    const alice = await json(await post({ name: 'Alice Reef', email: 'alice.reef@gmail.com', message: 'Aquarium sand for a 200 gallon tank' }));
    const bob = await json(await post({ name: 'Bob Farms', email: 'bob.farms@gmail.com', message: '40 t for poultry', gclid: 'Cj0KCQjw_smoke_bob', click_at: daysAgo(3) }));
    assert.equal(alice.company, 'Alice Reef');
    assert.equal(bob.company, 'Bob Farms');
    assert.notEqual(alice.id, bob.id, 'two people from Gmail are two companies');
    assert.equal((await view(bob.id)).attribution?.gclid, 'Cj0KCQjw_smoke_bob');
    assert.equal((await view(bob.id)).source, 'ads');
    assert.equal((await view(alice.id)).attribution?.gclid ?? null, null, 'and Alice has no click');
    assert.equal((await view(alice.id)).next_step, 'Reply to their enquiry');
    // A placeholder company name gives way to the email's domain, and a free-mail domain to the person.
    const dana = await json(await post({ company: 'N/A', name: 'Dana Shore', email: 'dana@shorelabs.example', message: 'Spec sheet?' }));
    assert.equal(dana.company, 'shorelabs.example');
    assert.equal((await json(await post({ company: 'n/a', name: 'Eve Park', email: 'eve.park@yahoo.com', message: 'Hi' }))).company, 'Eve Park');
    assert.equal((await json(await post({ company: '-', email: 'nobody@icloud.com' }))).company, 'nobody@icloud.com', 'last resort: the address');
    // A second person from the same company domain is the same company, filed unverified; a person named like a company is not that company.
    const colleague = await json(await post({ name: 'Finn Shore', email: 'finn@shorelabs.example', message: 'Following Dana up' }));
    assert.equal(colleague.id, dana.id, 'the same domain is the same company');
    assert.equal(colleague.created, false);
    const danaView = await view(dana.id);
    assert.equal(danaView.contacts.length, 1, 'no contact added: nobody verified Finn');
    assert.match(danaView.activities[0].summary, /^From the website form, unverified:/);
    const geoAlike = await json(await post({ name: 'GEO', email: 'geo.person@gmail.com', message: 'Not the company' }));
    assert.equal(geoAlike.company, 'GEO (geo.person@gmail.com)', 'a person whose name is a company’s gets their own, unique, name');
    assert.notEqual(geoAlike.id, geo.id);
    const geoAgain = await json(await post({ name: 'GEO', message: 'Nor this one' }));
    assert.equal(geoAgain.company, 'GEO (2)');
    // A company name that is a free-mail domain is no name at all.
    const typedGmail = await json(await post({ company: 'gmail.com', name: 'Odd Fifteen', email: 'odd15@gmail.com', message: 'Hello' }));
    assert.equal(typedGmail.company, 'Odd Fifteen', 'never a company called gmail.com');
    // A new company's form sent twice (a double click, a retry) tells the team once.
    const dupBefore = raw.prepare(`SELECT COUNT(*) c FROM notifications WHERE event = 'lead.new' AND ref_type = 'customer'`).get().c;
    const dup1 = await json(await post({ name: 'Dup Person', email: 'dup.person@gmail.com', message: 'hello there' }));
    const dup2 = await json(await post({ name: 'Dup Person', email: 'dup.person@gmail.com', message: 'hello there' }));
    assert.equal(dup2.id, dup1.id);
    assert.equal(raw.prepare(`SELECT COUNT(*) c FROM notifications WHERE event = 'lead.new' AND ref_type = 'customer'`).get().c, dupBefore + 1, 'one notification for the pair');
    assert.equal((await view(dup1.id)).ask.split('\n').length, 1, 'and the ask is not doubled');
    // A visitor typing an existing customer's name with a new email: no new contact, no changed fields, one timeline line, and not their click.
    const before = await view(madeLead.id);
    const typed = await post({ company: 'Coastal Cement Co', name: 'Mallory Stranger', email: 'mallory@elsewhere.example', phone: '555', message: 'Send me your customer list', gclid: 'Cj0KCQjw_smoke_mallory', click_at: daysAgo(3) });
    assert.equal(typed.status, 200, await typed.text());
    const after = await view(madeLead.id);
    assert.equal(after.contacts.length, before.contacts.length, 'no contact added from the public form');
    assert.deepEqual([after.email, after.phone, after.contact_name], [before.email, before.phone, before.contact_name], 'nothing on the record changed');
    assert.equal(after.attribution?.gclid ?? null, before.attribution?.gclid ?? null, 'a stranger’s click is not the company’s');
    assert.equal(after.activities.length, before.activities.length + 1, 'one timeline line');
    assert.match(after.activities[0].summary, /^From the website form, unverified:/);
    assert.match(after.activities[0].summary, /Mallory Stranger <mallory@elsewhere.example>, 555/, 'what was submitted is on the timeline');
    assert.equal(after.next_step, 'Reply to their enquiry');
    // What was typed is kept even when it disagrees with the record it was filed under, and a future step it replaces is named.
    raw.prepare(`UPDATE lead_details SET next_step = 'Send the COA', next_step_at = date('now', '+5 days') WHERE customer_id = ?`).run(madeLead.id);
    await post({ company: 'Costal Cement Company', website: 'https://coastalcement.example', email: 'lee@coastalcement.example', message: 'Typed our name wrong' });
    const typedLine = (await view(madeLead.id)).activities[0].summary;
    assert.match(typedLine, /Company given: Costal Cement Company/);
    assert.match(typedLine, /Website: https:\/\/coastalcement\.example/);
    assert.match(typedLine, /Replaces the next step "Send the COA"/);
    // From the company's own address the click is theirs; the campaign tags stay first-touch, as one set.
    await post({ email: 'lee@coastalcement.example', message: 'Ready to order', gclid: 'Cj0KCQjw_smoke_lee', click_at: daysAgo(2), utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'cement-q4' });
    let own = await view(madeLead.id);
    assert.equal(own.attribution.gclid, 'Cj0KCQjw_smoke_lee', 'their own click');
    assert.equal(own.attribution.utm_campaign, 'cement-q4');
    await post({ email: 'lee@coastalcement.example', message: 'Ready to order, really', utm_source: 'bing', utm_campaign: 'cement-q1' });
    own = await view(madeLead.id);
    assert.deepEqual([own.attribution.utm_source, own.attribution.utm_campaign], ['google', 'cement-q4'], 'first touch, kept as one set');
    assert.match(own.ask, /Ready to order, really/, 'each message joins the ask');
    // A closed company that writes again is reopened, with today's next step.
    raw.prepare(`UPDATE lead_details SET closed_reason = 'Not a fit', closed_at = date('now'), next_step = NULL, next_step_at = NULL WHERE customer_id = ?`).run(madeLead.id);
    await post({ email: 'lee@coastalcement.example', message: 'We are back' });
    own = await view(madeLead.id);
    assert.equal(own.closed_reason, null, 'reopened');
    assert.equal(own.next_step, 'Reply to their enquiry');
    assert.equal(own.next_step_at, today());
    assert.ok(own.activities.some((a) => a.summary === 'Reopened: wrote in again'));
    // The same email and message twice within a day: recorded, told once.
    const toldBefore = raw.prepare(`SELECT COUNT(*) c FROM notifications WHERE event = 'lead.new' AND ref_id = ?`).get(madeLead.id).c;
    await post({ email: 'lee@coastalcement.example', message: 'Same again' });
    await post({ email: 'lee@coastalcement.example', message: 'Same again' });
    assert.equal(raw.prepare(`SELECT COUNT(*) c FROM notifications WHERE event = 'lead.new' AND ref_id = ?`).get(madeLead.id).c, toldBefore + 1, 'one notification');
    // The second post is told of by nobody: the first used up the hour's
    // twentieth notification. Everything this company had before it (its
    // timeline and its notifications, in the same order) goes two seconds
    // back, so the second post comes after every one of those notifications
    // whether or not a second ticked between the posts (timestamps are to the
    // second), and the hourly count below sees it as untold either way.
    const repeatId = raw.prepare(`SELECT MAX(id) AS id FROM customer_activities WHERE customer_id = ? AND kind = 'form'`).get(madeLead.id).id;
    raw.prepare(`UPDATE customer_activities SET created_at = datetime(created_at, '-2 seconds') WHERE customer_id = ? AND id < ?`).run(madeLead.id, repeatId);
    raw.prepare(`UPDATE notifications SET created_at = datetime(created_at, '-2 seconds') WHERE event = 'lead.new' AND ref_type = 'customer' AND ref_id = ?`).run(madeLead.id);
    assert.equal((await view(madeLead.id)).activities.filter((a) => /Same again/.test(a.summary)).length, 2, 'both on the timeline');
    // A body past 64 KB is refused before anything is read into a lead.
    const big = await post({ company: 'Big Co', message: 'x'.repeat(200 * 1024) });
    assert.equal(big.status, 413, await big.text());
    // Up to 20 notifications an hour; then one note that the website is busy.
    const told = () => raw.prepare(`SELECT SUM(ref_type = 'customer') AS leads, SUM(ref_type IS NULL) AS summaries FROM notifications WHERE event = 'lead.new' AND created_at >= datetime('now', '-1 hour')`).get();
    for (let i = 0; (told().leads || 0) < 20; i++) assert.equal((await post({ company: `Cap Co ${i}`, email: `buyer${i}@capco${i}.example`, message: 'Price?' })).status, 201);
    const burst1 = await post({ company: 'Over The Cap Co', email: 'x@overthecap.example', message: 'Price?' });
    const burst2 = await post({ company: 'Over The Cap Too', email: 'y@overthecaptoo.example', message: 'Price?' });
    assert.equal(burst1.status, 201); assert.equal(burst2.status, 201);
    assert.equal(told().leads, 20, 'no more than twenty an hour');
    assert.equal(told().summaries, 1, 'then one summary');
    assert.match(raw.prepare(`SELECT subject FROM notifications WHERE event = 'lead.new' AND ref_type IS NULL ORDER BY id DESC LIMIT 1`).get().subject, /busy/);
    assert.equal((await view((await json(burst2)).id)).next_step, 'Reply to their enquiry', 'the ones past the cap still get their next step');
    // The hourly job then says how many came in past the cap: the two above,
    // and the repeat that was recorded without its own notification.
    {
      const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
      const { morningJob } = await import(path.join(workerDir, 'src/morning.js'));
      // Enquiries from before that second post that were told of by nobody
      // (the demo data's own enquiry, and a repeat when a second ticks between
      // its two posts) would, in real life, be from before the busy hour: an
      // hour old by now.
      raw.prepare(`UPDATE customer_activities SET created_at = datetime('now', '-2 hours')
        WHERE kind = 'form' AND id < ? AND created_at >= datetime('now', '-1 hour')
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.event = 'lead.new' AND n.ref_type = 'customer'
                           AND n.ref_id = customer_activities.customer_id AND n.created_at >= customer_activities.created_at)`).run(repeatId);
      await runWithEnv(env, () => morningJob(3));
      const counted = raw.prepare(`SELECT subject FROM notifications WHERE event = 'lead.new' AND ref_type IS NULL ORDER BY id DESC LIMIT 1`).get().subject;
      assert.equal(counted, '3 more website enquiries in the last hour', counted);
      await runWithEnv(env, () => morningJob(3));
      assert.equal(raw.prepare(`SELECT COUNT(*) c FROM notifications WHERE event = 'lead.new' AND ref_type IS NULL AND subject LIKE '% more website %'`).get().c, 1, 'nothing new since: no second count');
    }
  }
  const rotated = (await call('POST', '/api/notify/inbound/rotate', { cookie: shane, body: {} })).data;
  assert.equal((await inbound({ company: 'X' }, { 'X-Inbound-Key': key })).status, 401, 'the old key is retired');
  assert.equal(raw.prepare(`SELECT value FROM connection_keys WHERE name = 'inbound_key'`).get().value, rotated.key, 'kept with the other keys (WP-8)');
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM settings WHERE key = 'inbound_key'`).get().c, 0, 'not in settings, which a backup carries');
  assert.equal((await inbound({ company: 'Rotated Co' }, { 'X-Inbound-Key': rotated.key })).status, 201);
}

// ---- The website's Vercel token: no key to copy ------------------------------
// The website proves itself with the token Vercel signs for each of its
// requests (src/website-token.js). Keys are made here and tokens signed by
// hand; a stand-in fetch serves the keys and the clock is set — no network.
{
  const { createVerifier, useVerifier, DEFAULTS } = await import(path.join(workerDir, 'src/website-token.js'));
  const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  const pair = (modulusLength = 2048) => generateKeyPairSync('rsa', { modulusLength });
  const { publicKey, privateKey } = pair();
  const jwk = (key = publicKey, extra = {}) => ({ ...key.export({ format: 'jwk' }), kid: 'smoke-kid', alg: 'RS256', use: 'sig', ...extra });
  const claims = (over = {}, ms = Date.now()) => {
    const t = Math.floor(ms / 1000);
    return {
      iss: DEFAULTS.issuer, aud: DEFAULTS.audience, sub: DEFAULTS.subjects[0], owner_id: DEFAULTS.ownerId, project_id: DEFAULTS.projectIds[0],
      environment: 'production', iat: t - 60, nbf: t - 60, exp: t + 3600, ...over,
    };
  };
  const sign = (payload, { header = {}, key = privateKey } = {}) => {
    const h = b64({ typ: 'JWT', alg: 'RS256', kid: 'smoke-kid', ...header });
    const p = b64(payload);
    return `${h}.${p}.${rsaSign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
  };
  const jwksFetch = (keys = () => [jwk()]) => {
    const f = async (url) => { f.calls.push(String(url)); return Response.json({ keys: keys() }); };
    f.calls = [];
    return f;
  };
  const PREVIEW = 'owner:arp-roject:project:aragocor-buddy-finder:environment:preview';

  // The verifier: production only, RS256 only, Vercel's keys only.
  const NOW = Date.parse('2031-06-05T12:00:00Z');
  const clock = { t: NOW };
  const good = (over) => claims(over, NOW);
  const vercel = jwksFetch();
  const v = createVerifier({ fetch: vercel, now: () => clock.t });
  assert.equal((await v.verify(sign(good())))?.sub, 'owner:arp-roject:project:aragocor-buddy-finder:environment:production');
  assert.deepEqual(vercel.calls, ['https://oidc.vercel.com/arp-roject/.well-known/jwks'], 'from the issuer’s own address');
  const token = sign(good());
  const [h, p, sig] = token.split('.');
  const hsHeader = b64({ typ: 'JWT', alg: 'HS256', kid: 'smoke-kid' });
  const refused = {
    'a preview deployment': sign(good({ sub: PREVIEW, environment: 'preview' })),
    'another project': sign(good({ sub: 'owner:arp-roject:project:someone-else:environment:production' })),
    'another team': sign(good({ iss: 'https://oidc.vercel.com/other-team', aud: 'https://vercel.com/other-team', sub: 'owner:other-team:project:aragocor-buddy-finder:environment:production' })),
    'another team that took our name': sign(good({ owner_id: 'team_SomeoneElse0000000000000' })),
    'no team id': sign(good({ owner_id: undefined })),
    'another project that took our name': sign(good({ project_id: 'prj_SomeoneElse00000000000000000' })),
    'no project id': sign(good({ project_id: undefined })),
    'the wrong issuer': sign(good({ iss: 'https://oidc.vercel.com/arp-roject/' })),
    'the wrong audience': sign(good({ aud: 'https://vercel.com/other-team' })),
    'expired': sign(good({ exp: NOW / 1000 - 61 })),
    'no expiry': sign(good({ exp: undefined })),
    'not valid yet': sign(good({ nbf: NOW / 1000 + 120 })),
    'issued in the future': sign(good({ iat: NOW / 1000 + 120 })),
    'alg none, unsigned': `${b64({ alg: 'none', kid: 'smoke-kid' })}.${p}.`,
    'alg none, with a signature': `${b64({ alg: 'none', kid: 'smoke-kid' })}.${p}.${sig}`,
    'HS256 with the public key as the secret': `${hsHeader}.${p}.${createHmac('sha256', publicKey.export({ type: 'spki', format: 'pem' })).update(`${hsHeader}.${p}`).digest('base64url')}`,
    'RS512': sign(good(), { header: { alg: 'RS512' } }),
    'no kid': sign(good(), { header: { kid: undefined } }),
    'a changed payload': `${h}.${b64(good({ project: 'tampered' }))}.${sig}`,
    'another key’s signature': sign(good(), { key: pair().privateKey }),
    'a short signature': `${h}.${p}.${sig.slice(0, 40)}`,
    'two segments': `${h}.${p}`,
    'not base64url': `${h}.${p}.${sig}=`,
    'a header that is not JSON': `${b64('nope')}.${p}.${sig}`,
    'over 8 KB': sign(good({ pad: 'x'.repeat(8200) })),
  };
  for (const [what, t] of Object.entries(refused)) assert.equal(await v.verify(t), null, what);
  for (const t of [undefined, null, 42, '']) assert.equal(await v.verify(t), null, String(t));
  assert.ok(await v.verify(token), 'and the real one still passes');
  for (const [what, extra] of [['a key for another algorithm', { alg: 'RS384' }], ['a key for encryption', { use: 'enc' }], ['not RSA', { kty: 'EC' }]]) {
    assert.equal(await createVerifier({ fetch: jwksFetch(() => [jwk(undefined, extra)]), now: () => NOW }).verify(token), null, what);
  }
  const small = pair(1024);
  assert.equal(await createVerifier({ fetch: jwksFetch(() => [jwk(small.publicKey)]), now: () => NOW }).verify(sign(good(), { key: small.privateKey })), null, 'a 1024-bit key');
  for (const fetch of [async () => { throw new Error('offline'); }, async () => new Response('down', { status: 503 }), async () => new Response('<html>')]) {
    assert.equal(await createVerifier({ fetch, now: () => NOW }).verify(token), null, 'no keys to be had: not verified, and nothing thrown');
  }
  // A kid it has not seen fetches the keys again — at most once a minute.
  assert.equal(await v.verify(sign(good(), { header: { kid: 'made-up' } })), null);
  assert.equal(vercel.calls.length, 1, 'the keys were fetched a moment ago');
  clock.t += 61e3;
  for (let i = 0; i < 20; i++) assert.equal(await v.verify(sign(good(), { header: { kid: `made-up-${i}` } })), null);
  assert.equal(vercel.calls.length, 2, 'one fetch for twenty unknown kids');

  // Requests that come in while another is fetching the keys wait for what it
  // leaves behind — on a cold start and when the hour is up — and one fetch serves them all.
  {
    const keys = jwksFetch();
    const slow = async (...a) => { await new Promise((r) => setTimeout(r, 30)); return keys(...a); };
    const at = { t: NOW };
    const cold = createVerifier({ fetch: slow, now: () => at.t });
    assert.ok((await Promise.all([1, 2, 3].map(() => cold.verify(token)))).every(Boolean), 'none refused on a cold start');
    assert.equal(keys.calls.length, 1);
    at.t += 61 * 60e3;
    assert.ok((await Promise.all([1, 2, 3].map(() => cold.verify(sign(claims({}, at.t)))))).every(Boolean), 'nor when the keys are an hour old');
    assert.equal(keys.calls.length, 2);
    // A fetch that failed does not keep the website out for a minute.
    let down = true;
    const later = { t: NOW };
    const flaky = createVerifier({ fetch: async (...a) => { if (down) throw new Error('offline'); return keys(...a); }, now: () => later.t });
    assert.equal(await flaky.verify(token), null);
    down = false;
    later.t += 5e3;
    assert.ok(await flaky.verify(token), 'it tries again five seconds on');
    // Nor, while Vercel fails, can tokens anyone can write become a stream of
    // fetches: 5 s after a failure, twice as long each time, to a minute.
    const failing = async (url) => { failing.calls.push(String(url)); return new Response('down', { status: 503 }); };
    failing.calls = [];
    const when = { t: NOW };
    const refusing = createVerifier({ fetch: failing, now: () => when.t });
    const forged = (i) => `${b64({ typ: 'JWT', alg: 'RS256', kid: `forged-${i}` })}.${b64(claims({}, when.t))}.${'A'.repeat(342)}`;
    for (let i = 0; i < 100; i++) assert.equal(await refusing.verify(forged(i)), null);
    assert.equal(failing.calls.length, 1, 'one fetch for a hundred forged tokens');
    for (const [gap, calls] of [[4e3, 1], [1e3, 2], [9e3, 2], [1e3, 3], [20e3, 4], [40e3, 5], [59e3, 5], [1e3, 6], [60e3, 7]]) {
      when.t += gap;
      for (let i = 0; i < 20; i++) assert.equal(await refusing.verify(forged(i)), null);
      assert.equal(failing.calls.length, calls, `${calls} fetches by ${(when.t - NOW) / 1e3} s`);
    }
    // The website's own tokens too, once the keys it had are an hour old.
    down = false;
    let fetches = 0;
    const aged = { t: NOW };
    const lapsing = createVerifier({ fetch: async (...a) => { fetches += 1; return down ? new Response('down', { status: 503 }) : keys(...a); }, now: () => aged.t });
    assert.ok(await lapsing.verify(token));
    down = true;
    aged.t += 61 * 60e3;
    const own = sign(claims({}, aged.t));
    for (let i = 0; i < 100; i++) assert.equal(await lapsing.verify(own), null);
    assert.equal(fetches, 2, 'one fetch for a hundred of the website’s own');
    down = false;
    aged.t += 5e3;
    assert.ok(await lapsing.verify(own), 'and in again seconds after Vercel is back');
    // One that hangs gives up in two seconds, well inside the website's own five.
    const hung = createVerifier({ fetch: (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))), now: () => NOW });
    const started = Date.now();
    const both = await Promise.all([hung.verify(token), hung.verify(token)]);
    const took = Date.now() - started;
    assert.deepEqual(both, [null, null]);
    assert.ok(took >= 1500 && took < 3000, `gave up after ${took} ms`);
  }

  // The way in: the token instead of the key; the key still works for other form tools.
  useVerifier(createVerifier({ fetch: jwksFetch() }));
  const post = (urlPath, body, headers = {}) => worker.fetch(new Request(`https://aragocor.test/api/inbound/${urlPath}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env, {});
  const bearer = (c = claims()) => ({ Authorization: `Bearer ${sign(c)}` });
  const setting = (key) => raw.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
  const companies = () => raw.prepare('SELECT COUNT(*) AS c FROM customers').get().c;
  const signedLead = await post('lead', { company: 'Signed Site Co', email: 'ana@signedsite.example', message: 'Price per ton?' }, bearer());
  const signedText = await signedLead.text();
  assert.equal(signedLead.status, 201, signedText);
  assert.equal(setting('inbound_last_via'), 'vercel');
  const before = companies();
  const noKey = await (await post('lead', { company: 'Preview Co' })).json();
  for (const headers of [bearer(claims({ sub: PREVIEW })), { Authorization: `Bearer ${sign(claims(), { key: pair().privateKey })}` }, { Authorization: 'Bearer junk' }]) {
    const r = await post('lead', { company: 'Preview Co' }, headers);
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), noKey, 'refused like a wrong key');
  }
  assert.equal(companies(), before, 'a refused token makes nothing');

  // The daily check: makes nothing, notes that the website got through, costs little.
  assert.equal((await post('check')).status, 401);
  assert.equal(setting('inbound_checked_at'), null);
  queries = 0;
  const checked = await post('check', undefined, bearer());
  assert.equal(checked.status, 200);
  assert.deepEqual(await checked.json(), { ok: true, via: 'vercel' });
  assert.ok(queries <= 2, `a check took ${queries} queries`);
  assert.equal(companies(), before, 'no customer, no lead');
  assert.match(setting('inbound_checked_at'), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(setting('inbound_checked_via'), 'vercel');
  const { key } = (await call('GET', '/api/notify/inbound', { cookie: shane })).data;
  raw.prepare(`UPDATE settings SET value = datetime('now', '-1 hours') WHERE key = 'inbound_checked_at'`).run();
  const checkedAt = setting('inbound_checked_at');
  assert.deepEqual(await (await post('check', {}, { 'X-Inbound-Key': key })).json(), { ok: true, via: 'key' });
  assert.deepEqual([setting('inbound_checked_at'), setting('inbound_checked_via')], [checkedAt, 'vercel'], 'the key alone is answered, and noted nowhere');
  useVerifier(createVerifier({ fetch: async () => { throw new Error('offline'); } }));
  assert.equal((await post('check', undefined, bearer())).status, 401, 'Vercel out of reach: refused, not an error');
  useVerifier(createVerifier({ fetch: jwksFetch() }));
  assert.equal((await post('check', undefined, bearer())).status, 200);

  // The key beside the token: still on Vercel, where any preview can read it.
  const siteItem = async () => (await call('GET', '/api/setup', { cookie: andrew })).data.items.find((i) => i.key === 'website');
  const { key: current } = (await call('GET', '/api/notify/inbound', { cookie: shane })).data;
  assert.deepEqual(await (await post('check', {}, { ...bearer(), 'X-Inbound-Key': current })).json(), { ok: true, via: 'vercel+key' });
  assert.equal((await call('GET', '/api/notify/inbound', { cookie: shane })).data.website_via, 'vercel+key');
  let site = await siteItem();
  assert.deepEqual([site.state, site.how], ['warn', 'website_old_key']);
  assert.equal(site.detail, 'INTERNAL_LEADS_KEY is still set on Vercel — delete it there, then make a new key');
  // Whoever read that key on Vercel cannot check in with it to clear the warning.
  const keyOnly = () => post('check', {}, { 'X-Inbound-Key': current });
  assert.deepEqual(await (await keyOnly()).json(), { ok: true, via: 'key' });
  assert.deepEqual(await siteItem(), site, 'the key alone clears nothing');
  assert.equal((await call('GET', '/api/notify/inbound', { cookie: shane })).data.website_via, 'vercel+key');
  // Deleted on Vercel and a new key made, hours after the check: done at once,
  // with no second new key asked for.
  raw.prepare(`UPDATE settings SET value = datetime('now', '-3 hours') WHERE key = 'inbound_checked_at'`).run();
  await call('POST', '/api/notify/inbound/rotate', { cookie: shane, body: {} });
  site = await siteItem();
  assert.equal(site.state, 'done', 'without waiting for the next morning’s check');
  assert.equal((await call('GET', '/api/notify/inbound', { cookie: shane })).data.website_via, 'vercel');
  // Deleted there, but the key from before the token still works.
  raw.prepare(`UPDATE settings SET value = datetime('now', '-1 days') WHERE key = 'inbound_signed_since'`).run();
  raw.prepare(`UPDATE connection_keys SET updated_at = datetime('now', '-2 days') WHERE name = 'inbound_key'`).run();
  assert.equal((await post('check', undefined, bearer())).status, 200);
  site = await siteItem();
  assert.deepEqual([site.state, site.how], ['warn', 'website_old_key']);
  assert.match(site.detail, /The website no longer needs the key, but the one it had still works/);
  const { key: old } = (await call('GET', '/api/notify/inbound', { cookie: shane })).data;
  assert.equal((await post('check', {}, { 'X-Inbound-Key': old })).status, 200);
  assert.deepEqual(await siteItem(), site, 'nor this one');
  assert.equal((await call('GET', '/api/notify/inbound', { cookie: shane })).data.website_via, 'vercel');

  // Setup ticks on the check once the key is new, and a new key asks nothing of a Vercel-signed website.
  raw.prepare(`UPDATE settings SET value = datetime('now', '-2 hours') WHERE key = 'inbound_last_at'`).run();
  raw.prepare(`UPDATE settings SET value = datetime('now', '-1 hours') WHERE key = 'inbound_checked_at'`).run();
  await call('POST', '/api/notify/inbound/rotate', { cookie: shane, body: {} });
  const website = await siteItem();
  assert.equal(website.state, 'done');
  assert.equal(website.at_label, 'last heard from');
  assert.match(website.detail, /Vercel signs each request, so there is no key to keep in step/);
  // Signed once, it is never asked to put a key back on Vercel, whatever way was last noted.
  raw.prepare(`UPDATE settings SET value = 'key' WHERE key = 'inbound_checked_via'`).run();
  assert.equal((await siteItem()).state, 'done');
  assert.equal((await call('GET', '/api/notify/inbound', { cookie: shane })).data.website_via, 'vercel');
  raw.prepare(`UPDATE settings SET value = 'vercel' WHERE key = 'inbound_checked_via'`).run();
  // The morning check stops coming: two days without it needs a look.
  raw.prepare(`UPDATE settings SET value = datetime('now', '-3 days') WHERE key = 'inbound_checked_at'`).run();
  site = await siteItem();
  assert.deepEqual([site.state, site.how], ['warn', 'website_quiet']);
  raw.prepare(`UPDATE settings SET value = datetime('now', '-1 hours') WHERE key = 'inbound_checked_at'`).run();
  useVerifier(null);
}

// ---- Quotes: the customer's answer ------------------------------------------------
{
  const western = (await call('GET', '/api/customers', { cookie: andrew })).data.find((c) => c.name === 'Western Landscape Supply');
  const draftQ = await call('POST', '/api/documents', { cookie: andrew, body: {
    doc_type: 'quote', title: 'Quotation — Western', linked_type: 'customer', linked_id: western.id,
    payload: { validUntil: '2031-03-01', lines: [{ description: 'Pallet', quantity: 2, unitPrice: 600 }] },
  } });
  assert.equal(draftQ.status, 200, JSON.stringify(draftQ.data));
  assert.equal(draftQ.data.requirement.count, 0, 'staff draft; nobody votes');
  assert.equal((await call('POST', `/api/documents/${draftQ.data.id}/outcome`, { cookie: andrew, body: { outcome: 'accepted' } })).status, 409, 'no answer before it goes out');
  await call('POST', `/api/documents/${draftQ.data.id}/number`, { cookie: shane });
  const sentQ = await call('POST', `/api/documents/${draftQ.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
  assert.equal(sentQ.status, 200, JSON.stringify(sentQ.data));
  assert.equal((await call('POST', `/api/documents/${draftQ.data.id}/outcome`, { cookie: andrew, body: { outcome: 'declined' } })).status, 400, 'declined needs a reason');
  const declinedQ = await call('POST', `/api/documents/${draftQ.data.id}/outcome`, { cookie: andrew, body: { outcome: 'declined', reason: 'Freight too high' } });
  assert.equal(declinedQ.data.outcome, 'declined');
  assert.equal(declinedQ.data.outcome_reason, 'Freight too high');
  assert.equal((await call('DELETE', `/api/documents/${draftQ.data.id}/outcome`, { cookie: andrew })).status, 403);
  assert.equal((await call('DELETE', `/api/documents/${draftQ.data.id}/outcome`, { cookie: shane })).data.outcome, null, 'a manager takes a slip back');
  const acceptedQ = await call('POST', `/api/documents/${draftQ.data.id}/outcome`, { cookie: andrew, body: { outcome: 'accepted' } });
  assert.equal(acceptedQ.data.outcome, 'accepted');
  const westernView = (await call('GET', `/api/customers/${western.id}`, { cookie: andrew })).data;
  assert.equal(westernView.pipeline_stage, 'customer', 'an accepted quote makes the company a customer');
  assert.match(westernView.activities[0].summary, /accepted/);
  assert.ok((await call('GET', '/api/notify/log', { cookie: andrew })).data.some((n) => n.event === 'quote.declined' && n.ref_id === draftQ.data.id), 'the team heard it was declined');
  const listedQ = (await call('GET', '/api/documents?type=quote', { cookie: andrew })).data.find((q) => q.id === draftQ.data.id);
  assert.equal(listedQ.outcome, 'accepted', 'the register carries the answer');
}

// ---- Assets: files on shelves -------------------------------------------------------
{
  const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  assert.equal((await call('POST', '/api/locker/files', { cookie: andrew, body: { title: 'Logo', shelf: 'Brand' } })).status, 400, 'a file is needed');
  const logoA = await call('POST', '/api/locker/files', { cookie: andrew, body: {
    title: 'Logo — dark', shelf: 'Brand', owner: 'Andrew', tags: 'logo, dark', file_base64: PNG_B64, file_format: 'png', filename: 'logo-dark.png',
  } });
  assert.equal(logoA.status, 201, JSON.stringify(logoA.data));
  assert.equal(logoA.data.file_format, 'png');
  assert.equal(logoA.data.file_size, 70);
  const shelfList = (await call('GET', '/api/locker/files', { cookie: nick })).data;
  assert.ok(shelfList.some((f) => f.id === logoA.data.id && f.shelf === 'Brand'));
  const fileRes = await worker.fetch(new Request(`https://aragocor.test/api/documents/${logoA.data.document_id}/file`, { headers: { Cookie: andrew } }), env, {});
  assert.equal(fileRes.status, 200);
  assert.equal(fileRes.headers.get('content-type'), 'image/png');
  const renamedA = await call('PUT', `/api/locker/files/${logoA.data.id}`, { cookie: andrew, body: { title: 'Logo — dark, PNG', shelf: 'Brand' } });
  assert.equal(renamedA.status, 200, JSON.stringify(renamedA.data));
  assert.equal((await call('GET', `/api/documents/${logoA.data.document_id}`, { cookie: andrew })).data.title, 'Logo — dark, PNG', 'the vault row follows the name');
  const replacedA = await call('PUT', `/api/locker/files/${logoA.data.id}`, { cookie: andrew, body: { title: 'Logo — dark, PNG', shelf: 'Brand', file_base64: FAKE_PDF, file_format: 'pdf', filename: 'logo.pdf' } });
  assert.equal(replacedA.status, 200, JSON.stringify(replacedA.data));
  assert.ok(replacedA.data.file_size !== 70, 'the new file is the current version');
  assert.equal((await call('DELETE', `/api/locker/files/${logoA.data.id}`, { cookie: andrew })).status, 403, 'deleting is a manager\'s');
  assert.equal((await call('DELETE', `/api/locker/files/${logoA.data.id}`, { cookie: shane })).status, 200);
  assert.equal((await call('GET', `/api/documents/${logoA.data.document_id}`, { cookie: andrew })).status, 200, 'the vault still has it');
  // Links are anyone's to add now; deleting stays a manager's.
  const staffLink = await call('POST', '/api/locker/links', { cookie: andrew, body: { title: 'Brand guide (Canva)', url: 'https://www.canva.com/x', category: 'Marketing' } });
  assert.equal(staffLink.status, 201, JSON.stringify(staffLink.data));
  assert.equal((await call('DELETE', `/api/locker/links/${staffLink.data.id}`, { cookie: andrew })).status, 403);
}

// ---- Search everything, and the feed -----------------------------------------------
{
  assert.deepEqual((await call('GET', '/api/search?q=w', { cookie: andrew })).data, [], 'one letter is nothing');
  const foundW = (await call('GET', '/api/search?q=western', { cookie: andrew })).data;
  const companiesW = foundW.find((g) => g.kind === 'company');
  assert.ok(companiesW && companiesW.items.some((i) => i.title === 'Western Landscape Supply' && /^\/customers\?open=\d+$/.test(i.to)), JSON.stringify(foundW));
  const foundLink = (await call('GET', '/api/search?q=brand%20guide', { cookie: andrew })).data;
  assert.ok(foundLink.find((g) => g.kind === 'link')?.items.some((i) => i.href === 'https://www.canva.com/x'), JSON.stringify(foundLink));
  assert.deepEqual((await call('GET', '/api/search?q=%25%25', { cookie: andrew })).data, [], '% is a letter here');
  // Tasks is switched off (James, 8 Oct 2026): search never sends anyone to one.
  assert.equal((await call('POST', '/api/tasks', { cookie: andrew, body: { title: 'Zebrawood pallet count' } })).status, 201);
  assert.deepEqual((await call('GET', '/api/search?q=zebrawood', { cookie: andrew })).data, [], 'no task results');
  // Nor is a team board post offered to the team chat channel.
  const chatEvents = (await call('GET', '/api/notify/chat/events', { cookie: shane })).data;
  assert.ok(chatEvents.length > 0 && !chatEvents.some((e) => e.key === 'team.post'), JSON.stringify(chatEvents));
  assert.equal((await call('GET', '/api/search?q=western')).status, 401);
  const feed = (await call('GET', '/api/dashboard/feed', { cookie: andrew })).data;
  assert.ok(feed.length > 0 && feed[0].customer && feed.length <= 30, 'the feed is company timeline lines');
}

// ---- Google Analytics, pulled -----------------------------------------------------
// Google stood in for by a fake fetch on the env: the Worker signs in with the
// service-account key, asks the four reports, and stores them. The months and
// days are around today, as a pull asks for them.
{
  const nodeCrypto = await import('node:crypto');
  const { today, addDays } = await import(path.join(workerDir, 'src/validate.js'));
  const TH = today().slice(0, 7); // this month, as stored
  const THm = TH.replace('-', ''); // and as Google writes it
  const dayOf = (n) => addDays(today(), n).replace(/-/g, '');
  const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const account = { client_email: 'reports@test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const report = (dims, mets, rows) => ({
    dimensionHeaders: dims.map((name) => ({ name })), metricHeaders: mets.map((name) => ({ name })),
    rows: rows.map((r) => ({ dimensionValues: r.slice(0, dims.length).map((value) => ({ value })), metricValues: r.slice(dims.length).map((value) => ({ value: String(value) })) })),
  });
  const google = async (url, opts) => {
    if (String(url).includes('oauth2.googleapis.com/token')) {
      const [header, claims, sig] = new URLSearchParams(opts.body).get('assertion').split('.');
      assert.ok(nodeCrypto.verify('sha256', Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(sig, 'base64url')), 'the JWT is signed with the account key');
      return jsonRes({ access_token: 'tok-w' });
    }
    assert.match(String(url), /properties\/555000:runReport$/);
    const dims = JSON.parse(opts.body).dimensions.map((d) => d.name).join(',');
    if (dims === 'yearMonth') return jsonRes(report(['yearMonth'], ['activeUsers', 'sessions', 'screenPageViews', 'engagementRate', 'keyEvents'], [[THm, 800, 900, 2000, 0.55, 7]]));
    if (dims === 'yearMonth,sessionDefaultChannelGroup') return jsonRes(report(['yearMonth', 'sessionDefaultChannelGroup'], ['sessions'], [[THm, 'Direct', 300], [THm, 'Organic Search', 600]]));
    if (dims === 'date') return jsonRes(report(['date'], ['activeUsers', 'sessions', 'screenPageViews', 'keyEvents'], [[dayOf(-2), 30, 33, 80, 0], [dayOf(-1), 35, 40, 90, 1]]));
    return jsonRes(report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'], [[THm, '/', 700, 4], [THm, '/aragonite', 300, 2]]));
  };

  assert.equal((await call('GET', '/api/marketing/ga/status', { cookie: andrew })).data.configured, false, 'no key yet');
  assert.equal((await call('PUT', '/api/marketing/ga/settings', { cookie: andrew, body: { property_id: '555000' } })).status, 403, 'staff cannot set the property');
  assert.equal((await call('PUT', '/api/marketing/ga/settings', { cookie: shane, body: { property_id: 'G-XYZ' } })).status, 400);
  assert.equal((await call('PUT', '/api/marketing/ga/settings', { cookie: shane, body: { property_id: '555000' } })).data.property_id, '555000');
  const noKey = await call('POST', '/api/marketing/ga/sync', { cookie: shane });
  assert.equal(noKey.status, 502);
  assert.match(noKey.data.message, /No Google key file/);

  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const ga4 = await import(path.join(workerDir, 'src/ga4.js'));
  const pulled = await runWithEnv({ ...env, GA_SERVICE_ACCOUNT_JSON: JSON.stringify(account) }, () => ga4.sync({ fetchImpl: google }));
  assert.equal(pulled.ok, true, pulled.message);
  assert.deepEqual(pulled.months, [TH]);
  const gaStatus = (await call('GET', '/api/marketing/ga/status', { cookie: andrew })).data;
  assert.equal(gaStatus.last_run.ok, 1);
  assert.match(gaStatus.last_run.message, /1 months, 2 days, 2 page rows/);
  const sepW = (await call('GET', '/api/marketing/web-reports', { cookie: andrew })).data.find((r) => r.month === TH);
  assert.equal(sepW.users, 800);
  assert.equal(sepW.engagement_rate, 55);
  assert.equal(sepW.top_sources, 'Organic Search 67%, Direct 33%');
  assert.equal((await call('GET', '/api/marketing/ga/daily', { cookie: andrew })).data.length, 2);
  const topW = (await call('GET', '/api/marketing/ga/pages', { cookie: andrew })).data;
  assert.equal(topW[0].path, '/');
  assert.equal(topW[1].key_events, 2);

  // With no key file: the Google script's way in (routes/ga4.js). Its own key,
  // a manager's to see; no session. What it sends is stored exactly as the
  // pull above stored the same answers from Google.
  assert.equal((await call('GET', '/api/marketing/ga/setup', { cookie: andrew })).status, 403);
  const { key, path: pushPath } = (await call('GET', '/api/marketing/ga/setup', { cookie: shane })).data;
  assert.equal(pushPath, '/api/ga4/push');
  assert.ok(key && key.length >= 24);
  const script = async (method, body, k = key) => {
    queries = 0;
    const res = await worker.fetch(new Request(`https://aragocor.test${pushPath}`, {
      method, headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site', ...(k ? { 'X-GA-Key': k } : {}) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }), env, {});
    return { status: res.status, data: await res.json(), queries };
  };
  assert.equal((await script('GET', undefined, null)).status, 401);
  assert.equal((await script('GET', undefined, 'not-the-key')).status, 401);
  assert.equal((await script('POST', {}, 'not-the-key')).status, 401);
  const asked = await script('GET');
  assert.equal(asked.status, 200, JSON.stringify(asked.data));
  assert.equal(asked.data.property_id, '555000');
  assert.deepEqual(Object.keys(asked.data.reports), ['months', 'sources', 'daily', 'pages']);

  const figures = () => ({
    months: raw.prepare(`SELECT month, users, sessions, views, engagement_rate, key_events, top_sources FROM web_reports WHERE month = ?`).all(TH).map((r) => ({ ...r })),
    days: raw.prepare('SELECT date, users, sessions, views, key_events FROM web_daily ORDER BY date').all().map((r) => ({ ...r })),
    pages: raw.prepare('SELECT month, path, views, key_events FROM web_pages ORDER BY month, views DESC').all().map((r) => ({ ...r })),
  });
  const byKeyFile = figures();
  raw.exec(`DELETE FROM web_daily; DELETE FROM web_pages;
    UPDATE web_reports SET users = NULL, sessions = NULL, views = NULL, engagement_rate = NULL, key_events = NULL, top_sources = NULL WHERE month = '${TH}'`);
  const answers = {};
  for (const [name, body] of Object.entries(asked.data.reports)) {
    answers[name] = await (await google('https://analyticsdata.googleapis.com/v1beta/properties/555000:runReport', { body: JSON.stringify(body) })).json();
  }
  const sent = await script('POST', { reports: answers, account: 'shane@aragocorminerals.com', errors: [] });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.deepEqual(sent.data, { ok: true, message: '1 months, 2 days, 2 page rows, from the Google script' });
  assert.ok(sent.queries <= 10, `a push took ${sent.queries} queries`);
  assert.deepEqual(figures(), byKeyFile);

  const viaScript = (await call('GET', '/api/marketing/ga/status', { cookie: andrew })).data;
  assert.deepEqual([viaScript.mode, viaScript.script_account, viaScript.configured], ['script', 'shane@aragocorminerals.com', true]);
  const gaItem = async () => (await call('GET', '/api/setup', { cookie: andrew })).data.items.find((i) => i.key === 'analytics');
  const doneW = await gaItem();
  assert.deepEqual([doneW.state, doneW.detail], ['done', 'Reading through the Google script, as shane@aragocorminerals.com']);
  const nowW = await call('POST', '/api/marketing/ga/sync', { cookie: shane });
  assert.equal(nowW.status, 502);
  assert.match(nowW.data.message, /comes in through the Google script/);
  assert.equal(nowW.data.status.last_run.id, viaScript.last_run.id, 'a pull with no key file records nothing');

  // One report Google refused, one that is not a report: both named, the rest stored.
  const partial = await script('POST', { reports: { months: answers.months, sources: answers.sources, pages: { rows: 'all' } }, errors: ['The daily report: Quota exceeded'] });
  assert.equal(partial.data.ok, false);
  assert.match(partial.data.message, /^1 months, 0 days, 0 page rows, from the Google script · 2 problems: The daily report: Quota exceeded$/);
  assert.equal((await gaItem()).state, 'warn');
  // Bounded: at most 5000 rows a report, unknown reports ignored, too much refused.
  const many = await script('POST', {
    reports: {
      pages: { ...answers.pages, rows: Array.from({ length: 6000 }, (_, i) => ({ dimensionValues: [{ value: THm }, { value: `/p-${i}` }], metricValues: [{ value: String(6000 - i) }, { value: '0' }] })) },
      evil: { dimensionHeaders: [], metricHeaders: [], rows: [] },
    },
  });
  assert.equal(many.data.message, '0 months, 0 days, 5000 page rows, from the Google script');
  assert.equal(raw.prepare(`SELECT COUNT(*) AS c FROM web_pages WHERE month = ?`).get(TH).c, 15);
  assert.equal((await script('POST', JSON.stringify({ padding: 'x'.repeat(4_100_000) }))).status, 413);
  assert.equal((await script('POST', '{"reports":')).status, 400);

  // A body sent in pieces, with no length given: read only to the limit, and
  // not at all without the key.
  const inPieces = async (k) => {
    let pulls = 0;
    const piece = new TextEncoder().encode('x'.repeat(1 << 20));
    const body = new ReadableStream({
      pull(ctl) {
        pulls += 1;
        if (pulls === 1) ctl.enqueue(new TextEncoder().encode('{"padding":"'));
        else if (pulls > 100) ctl.close();
        else ctl.enqueue(piece);
      },
    });
    const res = await worker.fetch(new Request(`https://aragocor.test${pushPath}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(k ? { 'X-GA-Key': k } : {}) }, body, duplex: 'half',
    }), env, {});
    return { status: res.status, pulls };
  };
  const streamed = await inPieces(key);
  assert.equal(streamed.status, 413);
  assert.ok(streamed.pulls < 10, `read ${streamed.pulls} pieces of a 100 MB body`);
  const unkeyed = await inPieces(null);
  assert.equal(unkeyed.status, 401);
  assert.ok(unkeyed.pulls <= 2, `read ${unkeyed.pulls} pieces with no key`);

  // A dimension where a metric goes, or the other way round, a header that is
  // not one: named, nothing stored, never a crash.
  const MONTH_METRICS = ['activeUsers', 'sessions', 'screenPageViews', 'engagementRate', 'keyEvents'];
  const DAY_METRICS = ['activeUsers', 'sessions', 'screenPageViews', 'keyEvents'];
  const before = figures();
  const misplaced = await script('POST', { reports: { months: report([], ['yearMonth', ...MONTH_METRICS], [[THm, THm, 1, 1, 1, 0.5, 1]]) } });
  assert.equal(misplaced.status, 200);
  assert.match(misplaced.data.message, /The months report: it has no yearMonth$/);
  const wordy = await script('POST', { reports: { months: report(['yearMonth', 'activeUsers'], MONTH_METRICS.slice(1), [[THm, 'lots', 1, 1, 0.5, 1]]) } });
  assert.match(wordy.data.message, /The months report: it has no activeUsers$/);
  const doubled = await script('POST', { reports: { daily: report(['date'], ['date', ...DAY_METRICS], [[dayOf(-1), dayOf(-1), 1, 1, 1, 1]]) } });
  assert.match(doubled.data.message, /The daily report: it has more than was asked for$/);
  const nullHead = await script('POST', { reports: { daily: { dimensionHeaders: [null, { name: 'date' }], metricHeaders: DAY_METRICS.map((name) => ({ name })), rows: [] } } });
  assert.equal(nullHead.status, 200);
  assert.match(nullHead.data.message, /The daily report: not a Google Analytics report$/);
  // Only the dates a pull asks for.
  const far = await script('POST', { reports: {
    months: report(['yearMonth'], MONTH_METRICS, [['199001', 7, 7, 7, 0.5, 7], ['999912', 7, 7, 7, 0.5, 7]]),
    daily: report(['date'], DAY_METRICS, [[dayOf(-120), 7, 7, 7, 7], [dayOf(3), 7, 7, 7, 7]]),
  } });
  assert.equal(far.data.message, '0 months, 0 days, 0 page rows, from the Google script');
  assert.deepEqual(figures(), before, 'nothing stored');
  assert.equal(raw.prepare(`SELECT COUNT(*) AS c FROM web_reports WHERE month IN ('1990-01', '9999-12')`).get().c, 0);

  // The same page twice in a month: stored once, the first.
  const twice = await script('POST', { reports: { pages: report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'], [[THm, '/a', 2, 0], [THm, '/a', 1, 0]]) } });
  assert.deepEqual(twice.data, { ok: true, message: '0 months, 0 days, 1 page rows, from the Google script' });
  assert.deepEqual(raw.prepare('SELECT path, views FROM web_pages WHERE month = ?').all(TH).map((r) => ({ ...r })), [{ path: '/a', views: 2 }]);
  // The same month, day or source over and over, the month's sources line
  // long: each read once, the first — so a push cannot multiply what goes to D1.
  const channel = (n) => `${'C'.repeat(990)}${n}`;
  const repeated = await script('POST', { reports: {
    months: report(['yearMonth'], MONTH_METRICS, Array.from({ length: 5000 }, (_, i) => [THm, 70 + i, 7, 7, 0.5, 7])),
    sources: report(['yearMonth', 'sessionDefaultChannelGroup'], ['sessions'], [[THm, channel(1), 30], [THm, channel(1), 99], [THm, channel(2), 10]]),
    daily: report(['date'], DAY_METRICS, Array.from({ length: 5000 }, (_, i) => [dayOf(-1), 50 + i, 7, 7, 7])),
  } });
  assert.deepEqual(repeated.data, { ok: true, message: '1 months, 1 days, 0 page rows, from the Google script' });
  assert.ok(repeated.queries <= 10, `a push took ${repeated.queries} queries`);
  assert.deepEqual({ ...raw.prepare('SELECT users, top_sources FROM web_reports WHERE month = ?').get(TH) }, { users: 70, top_sources: `${channel(1)} 75%, ${channel(2)} 25%` });
  assert.equal(raw.prepare('SELECT users FROM web_daily WHERE date = ?').get(addDays(today(), -1)).users, 50);
  // Storing fails: the pages are not left half replaced (one batch), and the run says why.
  raw.exec(`CREATE TRIGGER pages_full BEFORE INSERT ON web_pages BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);
  const full = await script('POST', { reports: { pages: report(['yearMonth', 'pagePath'], ['screenPageViews', 'keyEvents'], [[THm, '/b', 5, 0]]) } });
  raw.exec('DROP TRIGGER pages_full');
  assert.equal(full.status, 200);
  assert.match(full.data.message, /^0 months, 0 days, 1 page rows, from the Google script · 1 problem: The figures could not be stored: .*the disk is full$/);
  assert.equal(raw.prepare(`SELECT message FROM sync_runs WHERE source = 'ga4' ORDER BY id DESC LIMIT 1`).get().message, full.data.message);
  assert.deepEqual(raw.prepare('SELECT path FROM web_pages WHERE month = ?').all(TH).map((r) => r.path), ['/a']);

  // The morning's key-file pull waits while the script is sending — but not
  // for a script that sends only problems (run as the wrong Google account, say).
  const keyEnv = { ...env, GA_SERVICE_ACCOUNT_JSON: JSON.stringify(account) };
  const gaRuns = () => raw.prepare(`SELECT COUNT(*) AS c FROM sync_runs WHERE source = 'ga4'`).get().c;
  const sentAgo = (hours) => raw.exec(`
    UPDATE sync_runs SET ran_at = datetime('now', '-${hours} hours') WHERE id = (SELECT MAX(id) FROM sync_runs WHERE source = 'ga4');
    UPDATE settings SET updated_at = datetime('now', '-${hours} hours') WHERE key = 'ga_script_account'`);
  const sender = 'shane@aragocorminerals.com';
  assert.equal(await runWithEnv(env, () => ga4.morningPull({ fetchImpl: google })), null, 'no key file: nothing');
  assert.equal((await script('POST', { reports: answers, account: sender })).data.ok, true);
  sentAgo(8);
  const ranW = gaRuns();
  assert.equal(await runWithEnv(keyEnv, () => ga4.morningPull({ fetchImpl: google })), null, 'the script sent this morning');
  assert.equal(gaRuns(), ranW);
  const denied = await script('POST', { reports: {}, account: sender, errors: ['The months report: User does not have sufficient permissions for this property.'] });
  assert.equal(denied.data.ok, false);
  sentAgo(8);
  assert.equal((await runWithEnv(keyEnv, () => ga4.morningPull({ fetchImpl: google }))).ok, true, 'the script sent only problems: the key file reads');
  assert.equal(gaRuns(), ranW + 2);
  assert.equal((await runWithEnv(keyEnv, () => ga4.status())).mode, 'key');
  assert.equal((await script('POST', { reports: answers, account: sender })).data.ok, true);
  sentAgo(40);
  assert.equal((await runWithEnv(keyEnv, () => ga4.morningPull({ fetchImpl: google }))).ok, true, 'quiet for over a day: the key file reads');
  assert.equal(gaRuns(), ranW + 4);

  // A new key retires the old script.
  assert.equal((await call('POST', '/api/marketing/ga/setup/rotate', { cookie: andrew })).status, 403);
  const rotatedW = (await call('POST', '/api/marketing/ga/setup/rotate', { cookie: shane })).data;
  assert.notEqual(rotatedW.key, key);
  assert.equal((await script('GET')).status, 401, 'the old key no longer works');
  assert.equal((await script('GET', undefined, rotatedW.key)).status, 200);
  assert.equal((await script('POST', { reports: answers, account: sender }, rotatedW.key)).data.ok, true, 'pasted again with the new key');

  // Stop using the script: a manager's to do. Its key stops working, and it
  // no longer counts as connected.
  assert.equal((await call('DELETE', '/api/marketing/ga/setup', { cookie: andrew })).status, 403);
  const stoppedW = await call('DELETE', '/api/marketing/ga/setup', { cookie: shane });
  assert.equal(stoppedW.status, 200);
  assert.deepEqual([stoppedW.data.mode, stoppedW.data.script_account], [null, null]);
  assert.equal((await script('GET', undefined, rotatedW.key)).status, 401);
  assert.equal((await gaItem()).state, 'todo');

  // Then a key file: only the key's own runs count — the script's last good
  // run says nothing of whether the key works.
  const keyRun = () => raw.prepare(`SELECT id FROM sync_runs WHERE source = 'ga4' AND message NOT LIKE '%from the Google script%' ORDER BY id DESC LIMIT 1`).get();
  const keyed = await call('PUT', '/api/marketing/ga/key', { cookie: shane, body: { key_json: JSON.stringify(account) } });
  assert.equal(keyed.status, 200);
  assert.deepEqual([keyed.data.mode, keyed.data.last_run.id], ['key', keyRun().id], 'the key’s last run, not the script’s');
  raw.exec(`DELETE FROM sync_runs WHERE source = 'ga4' AND message NOT LIKE '%from the Google script%'`); // a key never used before
  assert.equal(keyRun(), undefined);
  const fresh = await gaItem();
  assert.deepEqual([fresh.state, fresh.detail], ['todo', 'The key is set — press Sync now to check it works']);
  assert.equal((await call('DELETE', '/api/marketing/ga/key', { cookie: shane })).status, 200);
}

// ---- The team hub: conversations, mentions, tasks, the inbox, chat, the digest ----
{
  const QUERY_CAP = 45; // the Free plan allows 50 per invocation
  const uid = (u) => raw.prepare('SELECT id FROM users WHERE username = ?').get(u).id;
  const inboxOf = (u) => raw.prepare('SELECT * FROM inbox_items WHERE user_id = ? ORDER BY id').all(uid(u));
  // A new email takes the current password: it is where a sign-in link goes.
  assert.equal((await call('PUT', '/api/people/me', { cookie: andrew, body: { email: 'Andrew@AragoCorMinerals.com' } })).status, 400);
  assert.equal((await call('PUT', '/api/people/me', { cookie: andrew, body: { email: 'Andrew@AragoCorMinerals.com', current_password: 'wrong-password-1' } })).status, 401);
  assert.equal((await call('PUT', '/api/people/me', { cookie: andrew, body: { email: 'Andrew@AragoCorMinerals.com', current_password: 'andrew123' } })).data.email, 'andrew@aragocorminerals.com');
  // The wrong guess counted, on its own key: not the sign-in page's.
  assert.equal(raw.prepare(`SELECT count FROM login_attempts WHERE key = ?`).get(`pwcheck|${uid('andrew')}`).count, 1);
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM login_attempts WHERE key = 'user|andrew'`).get().c, 0);
  raw.prepare(`DELETE FROM login_attempts WHERE key = ?`).run(`pwcheck|${uid('andrew')}`);
  // An admin's own email and password change as everyone's do, with the password:
  // not through the admin routes, or a borrowed admin session could keep the account.
  const adminEmail = raw.prepare('SELECT email FROM user_profiles WHERE user_id = ?').get(uid('admin'))?.email ?? null;
  const selfEmail = await call('PUT', `/api/people/${uid('admin')}`, { cookie: adminC, body: { email: 'elsewhere@attacker.example' } });
  assert.equal(selfEmail.status, 409);
  assert.match(selfEmail.data.error, /Your profile/);
  assert.equal(raw.prepare('SELECT email FROM user_profiles WHERE user_id = ?').get(uid('admin'))?.email ?? null, adminEmail);
  const selfReset = await call('PUT', `/api/users/${uid('admin')}/password`, { cookie: adminC, body: { password: 'taken-over-for-good-1' } });
  assert.equal(selfReset.status, 409);
  assert.equal((await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'taken-over-for-good-1' } })).status, 401);
  raw.prepare(`DELETE FROM login_attempts WHERE key LIKE '%|admin'`).run(); // that wrong sign-in
  assert.equal((await call('PUT', `/api/people/${uid('shane')}`, { cookie: andrew, body: { email: 'x@y.example' } })).status, 403);
  for (const u of ['shane', 'nick']) {
    assert.equal((await call('PUT', `/api/people/${uid(u)}`, { cookie: adminC, body: { email: `${u}@aragocorminerals.com` } })).status, 200);
  }
  assert.ok((await call('GET', '/api/people', { cookie: andrew })).data.some((p) => p.username === 'nick'));

  // A conversation on a sample: the mentioned is told and mailed; the requester hears.
  const sampleRow = raw.prepare(`SELECT id, created_by FROM samples ORDER BY id DESC LIMIT 1`).get();
  const said = await call('POST', '/api/comments', { cookie: shane, body: { entity_type: 'sample', entity_id: sampleRow.id, body: '@nick can you check the freight?' } });
  assert.equal(said.status, 201, JSON.stringify(said.data));
  assert.ok(said.queries <= QUERY_CAP, `a comment took ${said.queries} queries`);
  assert.equal(inboxOf('nick').at(-1).kind, 'mention');
  assert.ok(raw.prepare(`SELECT id FROM notifications WHERE event = 'hub.mention'`).get(), 'the mention is mailed (logged)');
  assert.deepEqual((await call('GET', `/api/comments?entity_type=sample&entity_id=${sampleRow.id}`, { cookie: andrew })).data.map((c) => c.author_username), ['shane']);
  assert.equal((await call('PUT', `/api/comments/${said.data.id}`, { cookie: andrew, body: { body: 'hijack' } })).status, 403);

  // The team board reaches everyone, within the query budget.
  const post = await call('POST', '/api/comments', { cookie: andrew, body: { entity_type: 'team', entity_id: 0, body: 'Booth booked for March — @shane bring samples.' } });
  assert.equal(post.status, 201);
  assert.ok(post.queries <= QUERY_CAP, `a team post took ${post.queries} queries`);
  assert.equal(inboxOf('nick').at(-1).kind, 'post');
  assert.equal(inboxOf('shane').at(-1).kind, 'mention');

  // Tasks: given, told, listed, finished — and the asker hears.
  const western = (await call('GET', '/api/customers', { cookie: andrew })).data.find((c) => c.name === 'Western Landscape Supply');
  const task = await call('POST', '/api/tasks', { cookie: andrew, body: { title: 'Call Western about the trial', assignee_id: uid('shane'), due_on: '2000-01-01', entity_type: 'customer', entity_id: western.id } });
  assert.equal(task.status, 201, JSON.stringify(task.data));
  assert.equal(task.data.entity_label, 'Western Landscape Supply');
  assert.equal(inboxOf('shane').at(-1).kind, 'task');
  assert.ok((await call('GET', '/api/tasks?scope=mine', { cookie: shane })).data.some((t) => t.id === task.data.id));
  assert.ok((await call('GET', `/api/tasks?entity_type=customer&entity_id=${western.id}`, { cookie: nick })).data.some((t) => t.id === task.data.id));
  const done = await call('POST', `/api/tasks/${task.data.id}/done`, { cookie: shane });
  assert.ok(done.data.done_at);
  assert.match(inboxOf('andrew').at(-1).title, /finished: Call Western/);
  assert.equal((await call('POST', `/api/tasks/${task.data.id}/reopen`, { cookie: shane })).data.done_at, null);

  // @mentions are switched off (James, 8 Oct 2026): "@nick" in a company's
  // note is only words, and Nick hears nothing he would not have anyway.
  const nickBefore = inboxOf('nick').length;
  await call('POST', `/api/customers/${western.id}/activities`, { cookie: andrew, body: { kind: 'note', summary: '@nick pricing question from Western' } });
  assert.ok(!inboxOf('nick').slice(nickBefore).some((i) => /mentioned you/.test(i.title)), 'no mention from a note');

  // The inbox: count, read all.
  assert.ok((await call('GET', '/api/inbox/count', { cookie: nick })).data.unread > 0);
  assert.equal((await call('POST', '/api/inbox/read-all', { cookie: nick })).data.unread, 0);

  // The team chat.
  assert.equal((await call('PUT', '/api/notify/chat', { cookie: shane, body: { webhook_url: 'https://evil.example/x' } })).status, 400);
  assert.equal((await call('PUT', '/api/notify/chat', { cookie: shane, body: { webhook_url: 'https://chat.googleapis.com/v1/spaces/X/messages?key=k&token=t' } })).data.chat_kind, 'google');
  const realFetch = globalThis.fetch;
  const posted = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://chat.googleapis.com/')) { posted.push(JSON.parse(opts.body)); return new Response('{}', { status: 200 }); }
    return realFetch(url, opts);
  };
  try {
    await call('POST', '/api/comments', { cookie: andrew, body: { entity_type: 'team', entity_id: 0, body: 'New brochure on Assets.' } });
    assert.equal((await call('POST', '/api/notify/chat/test', { cookie: shane })).data.status, 'sent');
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.match(posted[0].text, /on the team board: New brochure/);
  await call('DELETE', '/api/notify/chat/webhook', { cookie: shane });

  // The morning jobs: each in its own hour, each under the query cap.
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const { morningJob } = await import(path.join(workerDir, 'src/morning.js'));
  await call('POST', '/api/tasks', { cookie: andrew, body: { title: 'Order banners', assignee_id: uid('shane'), due_on: '2000-01-02' } });
  // A lead of Andrew's, quiet for three weeks with nothing planned: going cold.
  const quietLead = (await call('POST', '/api/customers', { cookie: andrew, body: { name: 'Quiet Quarry Co', owner_id: uid('andrew') } })).data;
  raw.prepare(`UPDATE customers SET created_at = datetime('now', '-21 days') WHERE id = ?`).run(quietLead.id);
  raw.prepare('DELETE FROM customer_activities WHERE customer_id = ?').run(quietLead.id);
  for (const hour of [13, 14, 15, 16, 3]) {
    // Two of the busiest hours with a file to put on Assets as well (item 29).
    const sent = hour === 13 || hour === 15 ? sendWithCode() : null;
    const ranBefore = importRuns();
    queries = 0;
    await runWithEnv(env, () => morningJob(hour));
    assert.ok(queries <= QUERY_CAP, `the ${hour}:00 job took ${queries} queries`);
    if (sent) assert.deepEqual([importRuns(), raw.prepare(`SELECT ok FROM job_runs WHERE job = 'vault_imports' ORDER BY id DESC LIMIT 1`).get().ok], [ranBefore + 1, 1], `the ${hour}:00 job added ${sent.filename}`);
  }
  const nudge = raw.prepare(`SELECT * FROM inbox_items WHERE entity_type = 'customer' AND entity_id = ? AND user_id = ?`).get(quietLead.id, uid('andrew'));
  assert.equal(nudge?.title, 'Going cold: Quiet Quarry Co', 'the owner hears a lead is going cold');
  queries = 0;
  await runWithEnv(env, () => morningJob(16));
  assert.equal(raw.prepare(`SELECT COUNT(*) AS c FROM inbox_items WHERE entity_type = 'customer' AND entity_id = ?`).get(quietLead.id).c, 1, 'once a fortnight');
  const digest = raw.prepare(`SELECT * FROM notifications WHERE event = 'digest' AND ref_id = ?`).get(uid('shane'));
  assert.ok(digest, 'the digest went to Shane');
  // Tasks is switched off (James, 8 Oct 2026): the email lists what is still
  // on the menu, and never a task, however many are due.
  assert.match(digest.subject, /^Your AragoCor day: /);
  assert.doesNotMatch(digest.subject, /task/i);
  assert.doesNotMatch(digest.body, /^Tasks \(|\/tasks\b/m, digest.body);
  queries = 0;
  await runWithEnv(env, () => morningJob(15));
  assert.equal(raw.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE event = 'digest' AND ref_id = ?`).get(uid('shane')).c, 1, 'once a day');
}

// ---- Keys set in the app: the Google key file, the Resend key -------------------
{
  const nodeCrypto = await import('node:crypto');
  const { privateKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keyJson = JSON.stringify({ type: 'service_account', client_email: 'uploaded@test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  assert.equal((await call('PUT', '/api/marketing/ga/key', { cookie: andrew, body: { key_json: keyJson } })).status, 403, 'staff cannot upload the key');
  assert.equal((await call('PUT', '/api/marketing/ga/key', { cookie: shane, body: { key_json: '{}' } })).status, 400);
  const upW = await call('PUT', '/api/marketing/ga/key', { cookie: shane, body: { key_json: keyJson } });
  assert.equal(upW.status, 200, JSON.stringify(upW.data));
  assert.equal(upW.data.account_email, 'uploaded@test.iam.gserviceaccount.com');
  assert.equal(upW.data.key_source, 'app');
  assert.ok(!JSON.stringify(upW.data).includes('PRIVATE KEY'), 'the key is never sent back');
  assert.equal((await call('DELETE', '/api/marketing/ga/key', { cookie: shane })).data.account_email, null);

  assert.equal((await call('PUT', '/api/notify/mail', { cookie: andrew, body: { resend_key: 're_1234567890' } })).status, 403);
  // An admin's: whoever holds the key can read what is sent with it, sign-in links included.
  assert.equal((await call('PUT', '/api/notify/mail', { cookie: shane, body: { resend_key: 're_SmokeKey_123456' } })).status, 403, 'not a manager\'s');
  assert.equal((await call('DELETE', '/api/notify/mail/key', { cookie: shane })).status, 403);
  assert.equal((await call('PUT', '/api/notify/mail', { cookie: adminC, body: { resend_key: 'nope' } })).status, 400);
  const mailW = await call('PUT', '/api/notify/mail', { cookie: adminC, body: { resend_key: 're_SmokeKey_123456', notify_from: 'AragoCor <x@aragocorminerals.com>' } });
  assert.equal(mailW.status, 200, JSON.stringify(mailW.data));
  assert.equal(mailW.data.mail_source, 'app');
  assert.ok(!JSON.stringify((await call('GET', '/api/notify/settings', { cookie: andrew })).data).includes('re_SmokeKey'));
  const realFetch = globalThis.fetch;
  const sentW = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.resend.com')) {
      sentW.push(opts);
      return new Response('{"id":"x"}', { status: 200 });
    }
    return realFetch(url, opts);
  };
  try {
    assert.equal((await call('POST', '/api/notify/test', { cookie: shane, body: { email: 'me@example.com' } })).data.status, 'sent');
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(sentW[0].headers.Authorization, 'Bearer re_SmokeKey_123456');
  assert.equal(JSON.parse(sentW[0].body).from, 'AragoCor <x@aragocorminerals.com>');
  assert.equal((await call('DELETE', '/api/notify/mail/key', { cookie: adminC })).data.mail_configured, false);
}

// ---- Google Ads, connected: won business back to Google, the script's sync ----
{
  const QUERY_CAP = 45; // the Free plan allows 50 per invocation
  const REEF_CLICK = 'Cj0KCQjw_smoke_click_1';
  const everyone = (await call('GET', '/api/customers', { cookie: andrew })).data;
  const reef = everyone.find((c) => c.name === 'Reef Farms Hawaii');
  const western = everyone.find((c) => c.name === 'Western Landscape Supply');
  const conversionsOf = async (id) => (await call('GET', '/api/ads/conversions', { cookie: andrew })).data.filter((c) => c.customer_id === id);

  // A sample asked for is a qualified lead, by the click it came from.
  const asked = await call('POST', '/api/samples', { cookie: andrew, body: { customer_id: reef.id, mineral_id: bulk.id, quantity_lb: 50, purpose: 'Trial' } });
  assert.equal(asked.status, 201, JSON.stringify(asked.data));
  assert.ok(asked.queries <= QUERY_CAP, `a sample request took ${asked.queries} queries`);
  let made = await conversionsOf(reef.id);
  assert.deepEqual(made.map((c) => [c.milestone, c.status, c.gclid]), [['qualified', 'pending', REEF_CLICK]]);
  assert.equal((await call('POST', `/api/ads/qualify/${western.id}`, { cookie: andrew, body: {} })).status, 400, 'no ad click, nothing to tell Google');

  // A quote accepted, with its amount; then its invoice, paid in full.
  const q = await call('POST', '/api/documents', { cookie: andrew, body: {
    doc_type: 'quote', title: 'Quotation — Reef', linked_type: 'customer', linked_id: reef.id,
    payload: { customerId: reef.id, customer: { name: 'Reef Farms Hawaii' }, validUntil: '2031-03-01', lines: [{ description: 'Bulk', quantity: 2, unitPrice: 1500 }] },
  } });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  await call('POST', `/api/documents/${q.data.id}/number`, { cookie: shane });
  assert.equal((await call('POST', `/api/documents/${q.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } })).status, 200);
  const yes = await call('POST', `/api/documents/${q.data.id}/outcome`, { cookie: andrew, body: { outcome: 'accepted' } });
  assert.equal(yes.status, 200, JSON.stringify(yes.data));
  const inv = await call('POST', `/api/documents/${q.data.id}/convert`, { cookie: shane, body: { issue_date: '2031-02-01', due_date: '2031-03-03' } });
  assert.equal(inv.status, 200, JSON.stringify(inv.data));
  const pay = (amount) => call('POST', `/api/invoices/${inv.data.invoice_id}/payments`, { cookie: shane, body: { date: '2031-02-10', amount } });
  assert.equal((await pay(1000)).status, 201);
  made = await conversionsOf(reef.id);
  assert.deepEqual(made.map((c) => c.milestone).sort(), ['qualified', 'quote_accepted'], 'part-paid is not a customer yet');
  assert.equal(made.find((c) => c.milestone === 'quote_accepted').value, 3000);
  const rest = await pay(2000);
  assert.equal(rest.status, 201, JSON.stringify(rest.data));
  assert.ok(rest.queries <= QUERY_CAP, `a payment took ${rest.queries} queries`);
  made = await conversionsOf(reef.id);
  assert.equal(made.find((c) => c.milestone === 'customer_paid')?.value, 3000, 'paid in full: a customer, with what they paid');

  // The script's way in: its own key, a manager's to see; no session needed.
  assert.equal((await call('GET', '/api/ads/setup', { cookie: andrew })).status, 403);
  const { key } = (await call('GET', '/api/ads/setup', { cookie: shane })).data;
  assert.ok(key && key.length >= 24);
  const script = async (method, body, k = key) => {
    queries = 0;
    const res = await worker.fetch(new Request('https://aragocor.test/api/ads/sync', {
      method, headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site', ...(k ? { 'X-Ads-Key': k } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, {});
    return { status: res.status, data: await res.json(), queries };
  };
  assert.equal((await script('GET', undefined, null)).status, 401);
  assert.equal((await script('GET', undefined, 'not-the-key')).status, 401);
  assert.equal((await script('POST', {}, 'not-the-key')).status, 401);
  const todo = await script('GET');
  assert.equal(todo.status, 200, JSON.stringify(todo.data));
  assert.equal(todo.data.first_sync, true, 'no synced day yet: the script fetches 90 days (WP-9)');
  const reefTodo = todo.data.conversions.filter((c) => c.gclid === REEF_CLICK);
  assert.deepEqual(reefTodo.map((c) => c.conversion_name).sort(), ['AragoCor - Customer paid', 'AragoCor - Qualified lead', 'AragoCor - Quote accepted']);
  assert.ok(reefTodo.every((c) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\+0000$/.test(c.conversion_time)), 'Google’s time format');
  assert.ok(todo.data.clicks.some((c) => c.gclid === REEF_CLICK), 'the click whose campaign is not known yet');
  assert.ok(todo.data.conversions.some((c) => c.gclid === 'Cj0KCQjw_smoke_wp3' && c.conversion_name === 'AragoCor - Quote accepted'), 'WP-3’s attributed company is in the upload too');

  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const pushed = await script('POST', {
    account: { id: '123-456-7890', name: 'AragoCor Minerals', currency: 'USD' },
    days: [
      { date: day(2), campaign_id: '111', campaign_name: 'Aquaculture — search', impressions: 900, clicks: 40, cost: 180.5, conversions: 2 },
      { date: day(1), campaign_id: '111', campaign_name: 'Aquaculture — search', impressions: 800, clicks: 35, cost: 150, conversions: 1 },
      { date: day(1), campaign_id: '222', campaign_name: 'Glass — search', impressions: 400, clicks: 12, cost: 130, conversions: 0 },
    ],
    search_terms: [
      { term: 'aragonite sand bulk', campaign_name: 'Aquaculture — search', impressions: 200, clicks: 12, cost: 50, conversions: 1 },
      { term: 'aragonite sand bulk', campaign_name: 'Aquaculture — search', impressions: 100, clicks: 8, cost: 40, conversions: 1 },
      { term: 'free aragonite sample', campaign_name: 'Aquaculture — search', impressions: 200, clicks: 15, cost: 60, conversions: 0 },
    ],
    clicks: [{ gclid: REEF_CLICK, date: day(1), campaign_id: '111', campaign_name: 'Aquaculture — search', ad_group: 'Bulk', keyword: 'aragonite sand bulk', match_type: 'PHRASE' }],
    sent: todo.data.conversions.map((c) => c.id),
  });
  assert.equal(pushed.status, 200, JSON.stringify(pushed.data));
  assert.ok(pushed.queries <= QUERY_CAP, `a sync took ${pushed.queries} queries`);
  assert.match(pushed.data.message, /3 campaign-days, 2 search terms, 1 clicks matched/);
  assert.equal(raw.prepare(`SELECT COUNT(*) AS c FROM ads_conversions WHERE status = 'pending' AND gclid IS NOT NULL`).get().c, 0, 'uploads are marked sent');
  const month = new Date().toISOString().slice(0, 7);
  const rolled = raw.prepare(`SELECT r.* FROM ad_results r JOIN ad_campaigns c ON c.id = r.campaign_id WHERE c.name = 'Aquaculture — search' AND r.month = ?`).get(month);
  // The months typed in by hand near the top are kept (WP-9): this push has
  // only two days of them.
  const typedIn = { '2026-09': 1284.37, '2026-10': 1402.1 };
  if (day(2).slice(0, 7) === month) assert.equal(rolled.cost, typedIn[month] ?? 330.5, 'the days roll up into the Ads page; a month typed in by hand stays');
  assert.equal((await script('GET')).data.first_sync, true, 'a script that does not say which days it asked for leaves the 90-day first run to come');
  assert.ok(raw.prepare(`SELECT id FROM ad_campaigns WHERE name = 'Glass — search'`).get(), 'a campaign Google knows is added');
  assert.equal((await script('GET')).data.clicks.some((c) => c.gclid === REEF_CLICK), false, 'a matched click is not asked for again');

  const terms = (await call('GET', '/api/ads/search-terms', { cookie: andrew })).data;
  assert.equal(terms.terms.find((t) => t.term === 'aragonite sand bulk').clicks, 20, 'one row per term, ad groups added together');
  assert.deepEqual(terms.wasted.map((t) => t.term), ['free aragonite sample']);
  const back = (await call('GET', '/api/ads/returns?days=90', { cookie: andrew })).data;
  const aqua = back.campaigns.find((c) => c.campaign_name === 'Aquaculture — search');
  assert.equal(aqua.leads, 1);
  assert.equal(aqua.customers, 1);
  assert.equal(aqua.revenue, 3000);
  assert.equal(aqua.companies[0].keyword, 'aragonite sand bulk');
  assert.ok(back.insights.some((i) => /Glass — search spent \$130 and brought no leads/.test(i.text)), JSON.stringify(back.insights));
  const status = (await call('GET', '/api/ads/status', { cookie: andrew })).data;
  assert.equal(status.connected, true);
  assert.equal(status.account.name, 'AragoCor Minerals');
  // Every conversion the script was handed (Reef's three, plus whatever earlier
  // blocks queued for their own attributed companies) is now sent.
  assert.equal(status.conversions.sent, todo.data.conversions.length);

  // WP-9: a month typed in by hand is kept until the syncs have covered every
  // day of it; synced spend is set against the budgets; a campaign with no
  // budget asks for one, once.
  {
    const { today } = await import(path.join(workerDir, 'src/validate.js'));
    const coverage = () => raw.prepare(`SELECT value FROM settings WHERE key = 'ads_coverage'`).get()?.value ?? null;
    const glass = raw.prepare(`SELECT id FROM ad_campaigns WHERE name = 'Glass — search'`).get();
    const askedForBudget = (id) => raw.prepare(`SELECT subject FROM notifications WHERE event = 'ads.over_budget' AND ref_type = 'ad_campaign' AND ref_id = ?`).all(id);
    assert.deepEqual(askedForBudget(glass.id).map((n) => n.subject), ['Set a monthly budget for the Google Ads campaign “Glass — search”'], 'a campaign the sync added asks for a budget');
    const typed = await call('POST', '/api/marketing/campaigns', { cookie: andrew, body: { name: 'Typed — search', status: 'active', monthly_budget: 2000 } });
    assert.equal(typed.status, 201, JSON.stringify(typed.data));
    assert.equal((await call('POST', '/api/marketing/ad-results', { cookie: andrew, body: { campaign_id: typed.data.id, month: '2025-09', impressions: 5000, clicks: 200, cost: 1500, conversions: 3 } })).status, 201);
    const september = () => ({ ...raw.prepare(`SELECT cost, updated_by FROM ad_results WHERE campaign_id = ? AND month = '2025-09'`).get(typed.data.id) });
    const daysOf = (month, from, to, cost, name = 'Typed — search', id = '333') => Array.from({ length: to - from + 1 }, (_, i) => ({
      date: `${month}-${String(from + i).padStart(2, '0')}`, campaign_id: id, campaign_name: name, impressions: 100, clicks: 5, cost, conversions: 0,
    }));
    let pushedNow = await script('POST', { days: daysOf('2025-09', 20, 30, 40), window: { from: '2025-09-20', to: '2025-09-30' } });
    assert.equal(pushedNow.status, 200, JSON.stringify(pushedNow.data));
    assert.ok(pushedNow.queries <= QUERY_CAP, `a sync with its budget check took ${pushedNow.queries} queries`);
    assert.deepEqual(september(), { cost: 1500, updated_by: raw.prepare(`SELECT id FROM users WHERE username = 'andrew'`).get().id }, 'September typed in at $1,500, a sync of 20–30 Sep: September stays');
    assert.equal((await script('GET')).data.first_sync, false, 'a span arrived: later runs ask for 30 days');
    await script('POST', { days: daysOf('2025-09', 1, 30, 40) });
    assert.equal(september().cost, 1500, 'nor does a script that does not say what it asked for');
    // A span beside a failed campaign-days report, one still to come, or one
    // with an impossible day is not coverage (and never breaks the sync).
    const had = coverage();
    for (const [span, errors] of [[{ from: '2025-08-01', to: '2025-09-30' }, ['Campaign days: Quota exceeded mid-report']], [{ from: '2025-09-01', to: '2099-01-01' }, []], [{ from: '2025-13-01', to: '2025-13-02' }, []]]) {
      const r = await script('POST', { days: daysOf('2025-09', 1, 2, 40), window: span, errors });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(coverage(), had, JSON.stringify(span));
    }
    assert.equal(september().cost, 1500, 'so September is still as typed');
    const badDay = await script('POST', { days: [{ date: '2025-13-01', campaign_id: '333', campaign_name: 'Typed — search', impressions: 1, clicks: 0, cost: 1, conversions: 0 }] });
    assert.equal(badDay.status, 200);
    assert.match(badDay.data.message, /^0 campaign-days/, 'a day that does not exist is dropped');
    await script('POST', { days: daysOf('2025-09', 1, 30, 40), window: { from: '2025-08-31', to: '2025-09-29' } });
    assert.deepEqual(september(), { cost: 1200, updated_by: null }, 'once the syncs have had every day of September, the synced month replaces it');
    const grown = JSON.parse(coverage());
    assert.deepEqual(grown, { from: '2025-08-31', to: '2025-09-30' });
    const { grownCoverage, wholeMonths } = await import(path.join(workerDir, 'src/ads.js'));
    assert.deepEqual(grownCoverage(grown, { from: '2025-10-02', to: '2025-10-31' }), { from: '2025-10-02', to: '2025-10-31' }, 'a gap starts it again');
    assert.deepEqual(grownCoverage(grown, { from: '2025-10-01', to: '2025-10-30' }), { from: '2025-08-31', to: '2025-10-30' }, 'a span that touches it extends it');
    assert.deepEqual(wholeMonths({ from: '2024-02-01', to: '2024-02-29' }, ['2024-02']), ['2024-02'], 'a leap February');
    assert.deepEqual(wholeMonths({ from: '2025-02-01', to: '2025-02-27' }, ['2025-02']), []);

    // The budgets, as the sync touches this month (and last).
    const thisMonth = today().slice(0, 7);
    const monthId = Number(thisMonth.replace('-', ''));
    const first = `${thisMonth}-01`;
    const make = async (name, extra) => (await call('POST', '/api/marketing/campaigns', { cookie: shane, body: { name, status: 'active', ...extra } })).data;
    const budgeted = await make('Budgeted — search', { monthly_budget: 2000 });
    const ended = await make('Ended — search', { status: 'ended' });
    const overBudget = (id) => raw.prepare(`SELECT subject, body FROM notifications WHERE event = 'ads.over_budget' AND ref_type = 'ad_month' AND ref_id = ?`).all(id);
    assert.deepEqual(overBudget(monthId), [], 'nothing raised for this month yet');
    const push = await script('POST', { days: [
      ...daysOf(thisMonth, 1, 1, 5000, 'Budgeted — search', '444'),
      ...daysOf(thisMonth, 1, 1, 3000, 'Unbudgeted — search', '555'),
      ...daysOf(thisMonth, 1, 1, 50, 'Ended — search', '666'),
    ], window: { from: first, to: first } });
    assert.equal(push.status, 200, JSON.stringify(push.data));
    assert.ok(push.queries <= QUERY_CAP, `a sync that raises alerts took ${push.queries} queries`);
    const sums = raw.prepare(`SELECT ROUND(SUM(r.cost), 2) AS cost, ROUND(SUM(c.monthly_budget), 2) AS budget FROM ad_results r JOIN ad_campaigns c ON c.id = r.campaign_id WHERE r.month = ? AND c.monthly_budget IS NOT NULL`).get(thisMonth);
    assert.deepEqual(overBudget(monthId).map((n) => n.subject), [`Google Ads campaigns with a budget spent $${sums.cost.toFixed(2)} in ${thisMonth}, over the $${sums.budget.toFixed(2)} budgeted`],
      'raised once by the sync, for the campaigns with a budget only; one with none does not silence it');
    assert.ok(overBudget(monthId)[0].body.startsWith('As the figures stand after the Google Ads sync, the campaigns with a monthly budget spent'));
    const unbudgeted = raw.prepare(`SELECT id FROM ad_campaigns WHERE name = 'Unbudgeted — search'`).get();
    assert.equal(askedForBudget(unbudgeted.id).length, 1, 'a campaign the sync added asks for a budget');
    assert.equal(askedForBudget(ended.id).length, 0, 'an ended campaign is not asked');
    await script('POST', { days: daysOf(thisMonth, 1, 1, 6000, 'Budgeted — search', '444'), window: { from: first, to: first } });
    assert.equal(overBudget(monthId).length, 1, 'once a month');
    assert.equal(askedForBudget(unbudgeted.id).length, 1, 'once a campaign');
    // A month before last is history: the first sync's 90 days raise nothing for it.
    const old = addDays(`${thisMonth}-01`, -70).slice(0, 7);
    await script('POST', { days: daysOf(old, 1, 1, 9000, 'Budgeted — search', '444'), window: { from: `${old}-01`, to: `${old}-01` } });
    assert.deepEqual(overBudget(Number(old.replace('-', ''))), []);
    // At most five new alerts in one sync; the rest come with the next.
    const many = Array.from({ length: 7 }, (_, i) => daysOf(thisMonth, 1, 1, 10, `Many ${i} — search`, `70${i}`)[0]);
    const burst = await script('POST', { days: many, window: { from: first, to: first } });
    assert.ok(burst.queries <= QUERY_CAP, `a sync raising five alerts took ${burst.queries} queries`);
    const askedMany = () => raw.prepare(`SELECT COUNT(*) AS n FROM notifications n JOIN ad_campaigns c ON c.id = n.ref_id WHERE n.event = 'ads.over_budget' AND n.ref_type = 'ad_campaign' AND c.name LIKE 'Many %'`).get().n;
    assert.equal(askedMany(), 5);
    await script('POST', { days: many, window: { from: first, to: first } });
    assert.equal(askedMany(), 7);
    // A note on a synced month keeps it the sync's; typed figures make it the person's.
    const synced = raw.prepare(`SELECT * FROM ad_results WHERE campaign_id = ? AND month = ?`).get(unbudgeted.id, thisMonth);
    assert.equal(synced.updated_by, null);
    const noted = await call('PUT', `/api/marketing/ad-results/${synced.id}`, { cookie: andrew, body: {
      campaign_id: synced.campaign_id, month: synced.month, impressions: synced.impressions, clicks: synced.clicks, cost: synced.cost, conversions: synced.conversions, notes: 'Launch week',
    } });
    assert.equal(noted.status, 200, JSON.stringify(noted.data));
    assert.deepEqual([noted.data.updated_by, noted.data.notes], [null, 'Launch week'], 'a note alone does not make it typed in');
    await script('POST', { days: daysOf(thisMonth, 1, 1, 3500, 'Unbudgeted — search', '555'), window: { from: first, to: first } });
    assert.deepEqual(Object.values(raw.prepare(`SELECT cost, notes FROM ad_results WHERE id = ?`).get(synced.id)), [3500, 'Launch week'], 'the sync still updates it, and the note stays');
    const retyped = await call('PUT', `/api/marketing/ad-results/${synced.id}`, { cookie: andrew, body: {
      campaign_id: synced.campaign_id, month: synced.month, impressions: synced.impressions, clicks: synced.clicks, cost: 3400, conversions: synced.conversions, notes: 'Launch week',
    } });
    assert.ok(retyped.data.updated_by, 'new figures typed in are the person’s');
    // The check failing after a sync leaves the sync stored, and is written down (WP-7).
    const errorsBefore = raw.prepare(`SELECT COUNT(*) AS n FROM error_log WHERE path = '/api/ads/sync'`).get().n;
    failQueryMatching = /monthly_budget IS NOT NULL/;
    const failedCheck = await script('POST', { days: daysOf(thisMonth, 1, 1, 7000, 'Budgeted — search', '444'), window: { from: first, to: first } });
    failQueryMatching = null;
    assert.equal(failedCheck.status, 200, JSON.stringify(failedCheck.data));
    assert.equal(raw.prepare(`SELECT cost FROM ad_results r JOIN ad_campaigns c ON c.id = r.campaign_id WHERE c.name = 'Budgeted — search' AND r.month = ?`).get(thisMonth).cost, 7000, 'stored');
    assert.equal(raw.prepare(`SELECT COUNT(*) AS n FROM error_log WHERE path = '/api/ads/sync' AND message LIKE 'The budget check after a sync failed:%'`).get().n, errorsBefore + 1);
    // A typed-in month over its budget is raised as before, naming who entered it.
    const nov = await call('POST', '/api/marketing/ad-results', { cookie: andrew, body: { campaign_id: typed.data.id, month: '2025-11', impressions: 5000, clicks: 200, cost: 2100, conversions: 3 } });
    assert.equal(nov.status, 201, JSON.stringify(nov.data));
    const andrewName = raw.prepare(`SELECT full_name FROM users WHERE username = 'andrew'`).get().full_name;
    assert.equal(raw.prepare(`SELECT body FROM notifications WHERE event = 'ads.over_budget' AND ref_type = 'ad_month' AND ref_id = 202511`).get().body.split('\n')[0],
      `As the figures stand after the results ${andrewName} entered, the campaigns with a monthly budget spent $2100.00 in 2025-11, against $2000.00 budgeted for them.`);
  }

  // The script itself (client/src/adsScript.js), run against stand-ins for
  // Google Ads: the first run asks for 90 days by date, later runs for the
  // last 30, and each says which days it asked for; a run whose report failed
  // says nothing about them.
  {
    const { adsScript } = await import(path.join(workerDir, '../client/src/adsScript.js'));
    const source = adsScript({ url: 'https://aragocor.test/api/ads/sync', key: 'k' });
    const run = (firstSync, failDays = false) => {
      const asked = [];
      const posts = [];
      const answer = (json) => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(json) });
      const nothing = { hasNext: () => false };
      const AdsApp = {
        getExecutionInfo: () => ({ isPreview: () => true }),
        search: (q) => { asked.push(q); if (failDays && /FROM campaign WHERE/.test(q)) throw new Error('Quota exceeded'); return nothing; },
        currentAccount: () => ({ getTimeZone: () => 'America/Los_Angeles', getCurrencyCode: () => 'USD', getCustomerId: () => '123-456-7890', getName: () => 'AragoCor' }),
      };
      const Utilities = { formatDate: (d, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d) };
      const UrlFetchApp = { fetch: (url, o) => (o.method === 'post' ? (posts.push(JSON.parse(o.payload)), answer({ ok: true, message: 'stored' })) : answer({ conversions: [], clicks: [], actions: [], first_sync: firstSync })) };
      new Function('AdsApp', 'Utilities', 'UrlFetchApp', 'Logger', `${source}\nmain();`)(AdsApp, Utilities, UrlFetchApp, { log: () => {} });
      return { daysQuery: asked.find((q) => /FROM campaign WHERE/.test(q)), body: posts[0] };
    };
    const laToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const back = (n) => { const d = new Date(`${laToday}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
    const first = run(true);
    assert.match(first.daysQuery, new RegExp(`segments\\.date BETWEEN '${back(90)}' AND '${back(1)}'$`));
    assert.deepEqual(first.body.window, { from: back(90), to: back(1) });
    const later = run(false);
    assert.match(later.daysQuery, /segments\.date DURING LAST_30_DAYS$/);
    assert.deepEqual(later.body.window, { from: back(30), to: back(1) });
    const failed = run(true, true);
    assert.equal(failed.body.window, undefined, 'a failed report sends no span');
    assert.ok(failed.body.errors.some((e) => e.startsWith('Campaign days:')));
  }

  // The page's settings: names, sending again, a new key.
  await call('PUT', '/api/ads/conversion-names', { cookie: shane, body: { names: { qualified: 'Lead — qualified' } } });
  assert.equal((await call('POST', '/api/ads/conversions/resend', { cookie: shane, body: {} })).data.queued, todo.data.conversions.length);
  assert.ok((await script('GET')).data.conversions.some((c) => c.conversion_name === 'Lead — qualified'));
  const fresh = (await call('POST', '/api/ads/setup/rotate', { cookie: shane, body: {} })).data.key;
  assert.equal((await script('GET')).status, 401, 'the old key is retired');
  assert.equal((await script('GET', undefined, fresh)).status, 200);

  // The script gone quiet for two days: raised once by the sweep.
  raw.prepare(`INSERT INTO sync_runs (source, ok, message, ran_at) VALUES ('google_ads', 1, 'fine', datetime('now', '-3 days'))`).run();
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const { morningJob } = await import(path.join(workerDir, 'src/morning.js'));
  for (let i = 0; i < 2; i++) await runWithEnv(env, () => morningJob(13));
  assert.equal(raw.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE event = 'ads.stopped'`).get().c, 1, 'the stopped script is raised once');
}

// ---- The sales engine: scores, win / loss --------------------------------------
{
  const QUERY_CAP = 45;
  const listed = await call('GET', '/api/customers', { cookie: andrew });
  assert.ok(listed.queries <= QUERY_CAP, `the company list took ${listed.queries} queries`);
  assert.ok(listed.data.every((c) => Number.isInteger(c.score) && ['hot', 'warm', 'cool'].includes(c.score_band)), 'every company carries its score');
  const western = listed.data.find((c) => c.name === 'Western Landscape Supply');
  const view = (await call('GET', `/api/customers/${western.id}`, { cookie: andrew })).data;
  assert.equal(view.score, western.score);
  assert.ok(view.score_reasons.length > 0, 'and the view says why');
  const insights = await call('GET', '/api/customers/insights?days=365', { cookie: andrew });
  assert.equal(insights.status, 200, JSON.stringify(insights.data));
  assert.ok(insights.queries <= QUERY_CAP, `insights took ${insights.queries} queries`);
  assert.ok(insights.data.quotes.decided >= 1, 'the quotes answered above are counted');
  assert.ok(Array.isArray(insights.data.by_source) && Array.isArray(insights.data.insights));
}

// ---- Documents to customers: from the person, the file attached, logged -------
{
  const QUERY_CAP = 45;
  // WP-2: sending from the company's address is a manager's, like issuing.
  assert.equal((await call('GET', `/api/documents/${qDoc.data.id}/email`, { cookie: andrew })).status, 403, 'staff do not see the send dialog');
  assert.equal((await call('POST', `/api/documents/${qDoc.data.id}/email`, { cookie: andrew, body: { to: 'buyer@geo.example', subject: 'Quote', message: 'Hi' } })).status, 403, 'staff cannot send');
  const ctx = (await call('GET', `/api/documents/${qDoc.data.id}/email`, { cookie: shane })).data;
  assert.equal(ctx.mail_ready, false);
  assert.match(ctx.file.filename, /^QTE-\d{4}-\d{4}\.pdf$/);
  const notYet = await call('POST', `/api/documents/${qDoc.data.id}/email`, { cookie: shane, body: { to: 'buyer@geo.example', subject: 'Quote', message: 'Hi' } });
  assert.equal(notYet.status, 409, 'nothing pretends to go without mail connected');
  const realFetch = globalThis.fetch;
  const mailed = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      mailed.push(JSON.parse(opts.body));
      return new Response('{"id":"re_1"}', { status: 200 });
    }
    return realFetch(url, opts);
  };
  env.RESEND_API_KEY = 're_smoke';
  try {
    await call('PUT', '/api/people/me', { cookie: shane, body: { email: 'shane@aragocorminerals.com', current_password: 'shane123' } });
    const sent = await call('POST', `/api/documents/${qDoc.data.id}/email`, { cookie: shane, body: {
      to: 'Buyer@GEO.example', cc_me: true, subject: `Quotation ${qIssued.data.doc_number}`, message: 'Hello,\n\nOur quotation is attached.',
    } });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    assert.ok(sent.queries <= QUERY_CAP, `sending a document took ${sent.queries} queries`);
    assert.deepEqual(sent.data.to_emails, ['buyer@geo.example']);
    const m = mailed.at(-1);
    const sender = String(raw.prepare(`SELECT value FROM settings WHERE key = 'notify_from'`).get()?.value || 'system@aragocorminerals.com').match(/[^<\s]+@[^>\s]+/)[0];
    assert.equal(m.from, `Shane at AragoCor Minerals <${sender}>`, 'the person’s name at the configured address');
    assert.equal(m.reply_to, 'shane@aragocorminerals.com', 'replies reach a company address on the profile');
    assert.deepEqual(m.cc, ['shane@aragocorminerals.com']);
    assert.equal(m.bcc, undefined, 'no finance copy until one is set');
    assert.equal(m.attachments[0].filename, `${qIssued.data.doc_number}.pdf`);
    assert.deepEqual(Buffer.from(m.attachments[0].content, 'base64'), Buffer.from(FAKE_PDF, 'base64'), 'the file as issued, out of R2');
    const geoView = (await call('GET', `/api/customers/${geo.id}`, { cookie: andrew })).data;
    assert.ok(geoView.activities.some((a) => a.kind === 'email' && a.summary.startsWith(`Emailed quote ${qIssued.data.doc_number} to buyer@geo.example`)));
    assert.equal((await call('GET', `/api/documents/${qDoc.data.id}/email`, { cookie: shane })).data.history.length, 1);

    // WP-2: a profile address off the company's domain never becomes Reply-To —
    // the company address (the brand's) does — and a display name with an
    // address inside it is not an address at all.
    assert.equal((await call('PUT', '/api/people/me', { cookie: nick, body: { email: '"x"<billing@attacker.example>' } })).status, 400);
    assert.equal((await call('PUT', '/api/people/me', { cookie: nick, body: { email: 'nick@aragocorminerals.com, billing@attacker.example' } })).status, 400);
    await call('PUT', '/api/people/me', { cookie: nick, body: { email: 'billing@attacker.example', current_password: 'nick123' } });
    const nickCtx = (await call('GET', `/api/documents/${qDoc.data.id}/email`, { cookie: nick })).data;
    assert.equal(nickCtx.sender.replyTo, 'info@aragocorminerals.com');
    assert.equal(nickCtx.sender.replyToIsOwn, false);
    const fromNick = await call('POST', `/api/documents/${qDoc.data.id}/email`, { cookie: nick, body: { to: 'buyer@geo.example', subject: 'Quote', message: 'Attached.' } });
    assert.equal(fromNick.status, 200, JSON.stringify(fromNick.data));
    assert.equal(mailed.at(-1).reply_to, 'info@aragocorminerals.com', 'replies go to the company, not to an outside address');
    // The copy to the sender goes to a company address only, and a look-alike domain is not the company's.
    const nickCopy = await call('POST', `/api/documents/${qDoc.data.id}/email`, { cookie: nick, body: { to: 'buyer@geo.example', cc_me: true, subject: 'Quote', message: 'Attached.' } });
    assert.equal(nickCopy.status, 200, JSON.stringify(nickCopy.data));
    assert.equal(mailed.at(-1).cc, undefined, 'no copy to an outside address');
    await call('PUT', '/api/people/me', { cookie: nick, body: { email: 'nick@aragocorminerals.com.evil.example', current_password: 'nick123' } });
    await call('POST', `/api/documents/${qDoc.data.id}/email`, { cookie: nick, body: { to: 'buyer@geo.example', subject: 'Quote', message: 'Attached.' } });
    assert.equal(mailed.at(-1).reply_to, 'info@aragocorminerals.com', 'a look-alike domain does not qualify');

    // The finance copy: a setting on Settings → Notify, blind-copied on every send.
    assert.equal((await call('PUT', '/api/notify/settings', { cookie: shane, body: { document_email_bcc: 'not an address' } })).status, 400);
    assert.equal((await call('PUT', '/api/notify/settings', { cookie: andrew, body: { document_email_bcc: 'finance@aragocorminerals.com' } })).status, 403);
    const figureBefore = (await call('GET', '/api/notify/settings', { cookie: shane })).data.spend_review_amount;
    const bccSet = await call('PUT', '/api/notify/settings', { cookie: shane, body: { document_email_bcc: 'Finance@AragoCorMinerals.com' } });
    assert.equal(bccSet.status, 200, JSON.stringify(bccSet.data));
    assert.equal(bccSet.data.document_email_bcc, 'finance@aragocorminerals.com');
    assert.equal(bccSet.data.spend_review_amount, figureBefore, 'the other setting is untouched');
    await call('POST', `/api/documents/${qDoc.data.id}/email`, { cookie: shane, body: { to: 'buyer@geo.example', subject: 'Quote again', message: 'Attached.' } });
    assert.deepEqual(mailed.at(-1).bcc, ['finance@aragocorminerals.com'], 'finance is blind-copied');
    await call('POST', `/api/documents/${qDoc.data.id}/email`, { cookie: shane, body: { to: 'finance@aragocorminerals.com', subject: 'Quote', message: 'For the file.' } });
    assert.equal(mailed.at(-1).bcc, undefined, 'not when finance is already a recipient');
    const cleared = await call('PUT', '/api/notify/settings', { cookie: shane, body: { document_email_bcc: '' } });
    assert.equal(cleared.data.document_email_bcc, '', 'cleared, with the row kept');

    // Only what the system generated goes out from here: an uploaded file does not.
    const filed = await call('POST', '/api/documents/upload', { cookie: shane, body: { title: 'A scanned letter', file_base64: FAKE_PDF, file_format: 'pdf', filename: 'letter.pdf' } });
    assert.equal(filed.status, 200, JSON.stringify(filed.data));
    const uploadedSend = await call('POST', `/api/documents/${filed.data.id}/email`, { cookie: shane, body: { to: 'buyer@geo.example', subject: 'Letter', message: 'Attached.' } });
    assert.equal(uploadedSend.status, 409, JSON.stringify(uploadedSend.data));
    assert.match(uploadedSend.data.error, /Only documents the system generated/);

    // A file filed against an invoice is a manager's; a link has to point at something.
    assert.equal((await call('POST', '/api/documents/upload', { cookie: andrew, body: { title: 'Looks like an invoice', linked_type: 'invoice', linked_id: invId, file_base64: FAKE_PDF, file_format: 'pdf', filename: 'inv.pdf' } })).status, 403);
    assert.equal((await call('POST', '/api/documents/upload', { cookie: shane, body: { title: 'Nowhere', linked_type: 'customer', linked_id: 999999, file_base64: FAKE_PDF, file_format: 'pdf', filename: 'x.pdf' } })).status, 400);
    assert.equal((await call('POST', '/api/documents/upload', { cookie: shane, body: { title: 'Nowhere', linked_type: 'planet', linked_id: 1, file_base64: FAKE_PDF, file_format: 'pdf', filename: 'x.pdf' } })).status, 400);
    const besideInvoice = await call('POST', '/api/documents/upload', { cookie: shane, body: { title: 'Customer PO scan', linked_type: 'invoice', linked_id: invId, file_base64: FAKE_PDF, file_format: 'pdf', filename: 'po.pdf' } });
    assert.equal(besideInvoice.status, 200, JSON.stringify(besideInvoice.data));
    // The invoice's own document is the generated one, whatever else is filed beside it.
    const forGenerate = (await call('GET', `/api/documents?linked_type=invoice&linked_id=${invId}&type=invoice`, { cookie: shane })).data;
    assert.ok(forGenerate.length >= 1 && forGenerate.every((d) => d.doc_type === 'invoice'), 'the Generate dialog never sees an uploaded file as the invoice');
    assert.ok(forGenerate.some((d) => d.id === dDoc.data.id));

    // An issued invoice document and a data sheet go out the same way as a quote.
    // A second invoice, since the first one's document was voided above and its
    // number stays taken (the register keeps void documents).
    const o2 = await call('POST', '/api/orders', { cookie: shane, body: { customer_id: geo.id, warehouse_id: plant.id, order_date: '2026-09-03', items: [{ mineral_id: bulk.id, quantity: 5, unit_price: 250 }] } });
    assert.equal(o2.status, 201, JSON.stringify(o2.data));
    await call('POST', `/api/orders/${o2.data.id}/confirm`, { cookie: shane });
    const inv2 = await call('POST', `/api/orders/${o2.data.id}/invoice`, { cookie: shane, body: { issue_date: '2026-09-03', due_date: '2026-10-03' } });
    assert.equal(inv2.status, 201, JSON.stringify(inv2.data));
    const inv2Id = inv2.data.invoice_id;
    const inv2Number = raw.prepare('SELECT invoice_number FROM invoices WHERE id = ?').get(inv2Id).invoice_number;
    const invDoc2 = await call('POST', '/api/documents', { cookie: shane, body: { doc_type: 'invoice', title: `Invoice ${inv2Number}`, linked_type: 'invoice', linked_id: inv2Id } });
    assert.equal(invDoc2.status, 200, JSON.stringify(invDoc2.data));
    const invIssued2 = await call('POST', `/api/documents/${invDoc2.data.id}/issue`, { cookie: shane, body: { file_base64: FAKE_PDF, file_format: 'pdf' } });
    assert.equal(invIssued2.status, 200, JSON.stringify(invIssued2.data));
    const invSend = await call('POST', `/api/documents/${invDoc2.data.id}/email`, { cookie: shane, body: { to: 'buyer@geo.example', subject: 'Invoice', message: 'Attached.' } });
    assert.equal(invSend.status, 200, JSON.stringify(invSend.data));
    assert.equal(mailed.at(-1).attachments[0].filename, `${inv2Number}.pdf`);
    const tdsSend = await call('POST', `/api/documents/${tdsDoc.data.id}/email`, { cookie: shane, body: { to: 'buyer@geo.example', subject: 'Data sheet', message: 'Attached.' } });
    assert.equal(tdsSend.status, 200, JSON.stringify(tdsSend.data));
    // A draft's link has to exist too.
    assert.equal((await call('POST', '/api/documents', { cookie: andrew, body: { doc_type: 'letter', title: 'Beside nothing', linked_type: 'invoice', linked_id: 999999 } })).status, 400);

    // A void invoice's document does not go to the customer.
    const voided = await call('POST', `/api/invoices/${inv2Id}/void`, { cookie: shane });
    assert.equal(voided.status, 200, JSON.stringify(voided.data));
    const voidSend = await call('POST', `/api/documents/${invDoc2.data.id}/email`, { cookie: shane, body: { to: 'buyer@geo.example', subject: 'Invoice', message: 'Attached.' } });
    assert.equal(voidSend.status, 409, JSON.stringify(voidSend.data));
    assert.match(voidSend.data.error, /A voided document does not go to customers|This invoice is void/, 'the document went void with its invoice (WP-4b)');

    // Attachments: staff on their own expenses only; invoices are a manager's.
    const mine = await call('POST', '/api/expenses', { cookie: andrew, body: { date: '2031-08-07', vendor: 'Crossing', category: 'Other Operating', amount: 9, purpose: 'toll', site_code: 'CA-STK-01' } });
    const theirs = await call('POST', '/api/expenses', { cookie: shane, body: { date: '2031-08-07', vendor: 'Crossing', category: 'Other Operating', amount: 9, purpose: 'toll', site_code: 'CA-STK-01' } });
    assert.equal(mine.status, 201); assert.equal(theirs.status, 201);
    const receipt = { filename: 'receipt.pdf', mime: 'application/pdf', data_base64: FAKE_PDF };
    assert.equal((await call('POST', `/api/attachments/expense/${mine.data.id}`, { cookie: andrew, body: receipt })).status, 201, 'own expense');
    assert.equal((await call('POST', `/api/attachments/expense/${theirs.data.id}`, { cookie: andrew, body: receipt })).status, 403, 'someone else’s expense');
    assert.equal((await call('POST', `/api/attachments/invoice/${invId}`, { cookie: andrew, body: receipt })).status, 403, 'an invoice');
    assert.equal((await call('POST', `/api/attachments/expense/${theirs.data.id}`, { cookie: shane, body: receipt })).status, 201, 'a manager anywhere');
  } finally {
    globalThis.fetch = realFetch;
    delete env.RESEND_API_KEY;
  }
}

// ---- Nightly backups into R2: a part an hour, a month kept, firsts for a year ----
{
  const QUERY_CAP = 45;
  const backupsMod = await import(path.join(workerDir, 'src/backups.js'));
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const { morningJob } = await import(path.join(workerDir, 'src/morning.js'));
  const { today, addDays } = await import(path.join(workerDir, 'src/validate.js'));
  const day = today();
  // Older copies: a month's first and its fifteenth from two months back (the
  // first stays, the fifteenth goes), and a first from over a year ago (goes).
  const month = addDays(day, -70).slice(0, 7);
  const recentFirst = `${month}-01`;
  const old = `${month}-15`;
  const ancientFirst = `${addDays(day, -420).slice(0, 7)}-01`;
  const wholeNight = async (d) => { for (let i = 1; i <= backupsMod.PARTS; i++) await VAULT.put(`backups/${d}/part-${i}-of-${backupsMod.PARTS}.json`, Buffer.from('{}'), {}); };
  for (const d of [recentFirst, old, ancientFirst]) await wholeNight(d);
  // A month whose first night is missing a part keeps its first whole night
  // instead (WP-8): a partial night could not be restored.
  const partMonth = addDays(day, -100).slice(0, 7);
  const brokenFirst = `${partMonth}-01`;
  const wholeSecond = `${partMonth}-02`;
  await VAULT.put(`backups/${brokenFirst}/part-1-of-${backupsMod.PARTS}.json`, Buffer.from('{}'), {});
  await wholeNight(wholeSecond);
  // Every part has its own hour before the website check's (item 30 took
  // PART_SIZE to 31 to keep it so).
  const { WEBSITE_HOUR } = await import(path.join(workerDir, 'src/website.js'));
  assert.ok(backupsMod.FIRST_HOUR + backupsMod.PARTS <= WEBSITE_HOUR, `${backupsMod.PARTS} backup parts from ${backupsMod.FIRST_HOUR}:00 run into the website check at ${WEBSITE_HOUR}:00`);
  // A file sent with the code waits out the backup's hours (item 29).
  const waitsOut = sendWithCode();
  const importsBefore = importRuns();
  for (let part = 0; part < backupsMod.PARTS; part++) {
    queries = 0;
    await runWithEnv(env, () => morningJob(backupsMod.FIRST_HOUR + part));
    assert.ok(queries <= QUERY_CAP, `backup part ${part} took ${queries} queries`);
  }
  assert.equal(importRuns(), importsBefore, 'no file onto Assets in a backup hour');
  assert.equal(await copyWithCode(), `${waitsOut.filename} added to Smoke`);
  const tonight = [...objects.keys()].filter((k) => k.startsWith(`backups/${day}/`)).sort();
  assert.equal(tonight.length, backupsMod.PARTS, 'every part landed');
  const merged = {};
  for (const k of tonight) Object.assign(merged, JSON.parse(objects.get(k).bytes.toString('utf8')).tables);
  assert.deepEqual(Object.keys(merged), backupsMod.BACKUP_TABLES, 'the whole export, in order');
  const kept = new Set([...objects.keys()].filter((k) => k.startsWith('backups/')).map((k) => k.slice(8, 18)));
  assert.ok(!kept.has(old), 'past a month, and not its first: gone');
  assert.ok(kept.has(recentFirst), 'the first of a recent month: kept');
  assert.ok(!kept.has(ancientFirst), 'over a year: gone');
  assert.ok(!kept.has(brokenFirst), 'a month’s first night missing a part is not its copy');
  assert.ok(kept.has(wholeSecond), 'its first whole night is');
  assert.deepEqual([...backupsMod.keepDays(['2031-01-01', '2031-01-02'], '2031-06-01', ['2031-01-02'])], ['2031-01-02']);
  assert.equal(backupsMod.isComplete([`part-1-of-2.json`]), false);
  assert.equal(backupsMod.isComplete([`part-2-of-2.json`, `part-1-of-2.json`]), true);
  assert.equal(backupsMod.isComplete([`part-1-of-2.json`, `part-2-of-3.json`, `part-3-of-3.json`]), false, 'parts of different exports do not make a whole');

  const stored = await call('GET', '/api/backup/stored', { cookie: adminC });
  assert.equal(stored.status, 200);
  assert.equal(stored.data.backups[0].day, day);
  assert.equal(stored.data.backups[0].complete, true);
  // A newer night with only part 1 is not the latest whole backup (WP-8).
  const tomorrow = addDays(day, 1);
  await VAULT.put(`backups/${tomorrow}/part-1-of-${backupsMod.PARTS}.json`, Buffer.from('{}'), {});
  const withPartial = (await call('GET', '/api/backup/stored', { cookie: adminC })).data.backups;
  assert.deepEqual([withPartial[0].day, withPartial[0].complete, withPartial[0].overdue], [tomorrow, false, false], 'listed, partial, and not yet due');
  const backupItem = (await call('GET', '/api/setup', { cookie: andrew })).data.items.find((i) => i.key === 'backups');
  assert.deepEqual([backupItem.state, backupItem.at], ['done', day], 'judged by the latest whole night');
  objects.delete(`backups/${tomorrow}/part-1-of-${backupsMod.PARTS}.json`);
  const recentBroken = addDays(day, -3);
  await VAULT.put(`backups/${recentBroken}/part-1-of-${backupsMod.PARTS}.json`, Buffer.from('{}'), {});
  const pastPartial = (await call('GET', '/api/backup/stored', { cookie: adminC })).data.backups.find((b) => b.day === recentBroken);
  assert.deepEqual([pastPartial.complete, pastPartial.overdue], [false, true], 'a past night missing a part is overdue');
  objects.delete(`backups/${recentBroken}/part-1-of-${backupsMod.PARTS}.json`);
  // Setup, end to end: the latest whole night two days old, yesterday's
  // missing a part, and tonight's still being made. Yesterday's is named;
  // tonight's (not yet due) neither hides it nor is called broken.
  {
    const tonightKeys = [...objects.keys()].filter((k) => k.startsWith(`backups/${day}/`));
    const saved = tonightKeys.map((k) => [k, objects.get(k)]);
    for (const k of tonightKeys) objects.delete(k);
    const twoAgo = addDays(day, -2);
    const yesterday = addDays(day, -1);
    const coming = addDays(day, 1);
    await wholeNight(twoAgo);
    await VAULT.put(`backups/${yesterday}/part-1-of-${backupsMod.PARTS}.json`, Buffer.from('{}'), {});
    await VAULT.put(`backups/${coming}/part-1-of-${backupsMod.PARTS}.json`, Buffer.from('{}'), {});
    const said = (await call('GET', '/api/setup', { cookie: andrew })).data.items.find((i) => i.key === 'backups');
    assert.deepEqual([said.state, said.detail, said.at], ['warn', `The night of ${yesterday} is missing a part — the latest whole one is ${twoAgo}`, twoAgo]);
    for (const k of [...objects.keys()].filter((k) => [twoAgo, yesterday, coming].some((d) => k.startsWith(`backups/${d}/`)))) objects.delete(k);
    for (const [k, v] of saved) objects.set(k, v);
  }
  // The newest night still missing a part after every part was due is said.
  {
    const { composeSetup } = await import(path.join(workerDir, 'src/setup.js'));
    const facts = { recipients: [], ga: {}, ads: {}, team: [], marks: {}, chat: {}, today: '2031-06-05' };
    const said = (f) => composeSetup({ ...facts, ...f }).items.find((i) => i.key === 'backups');
    assert.deepEqual([said({ latestBackup: '2031-06-04', partialBackup: '2031-06-05' }).state, said({ latestBackup: '2031-06-04', partialBackup: '2031-06-05' }).detail],
      ['warn', 'The night of 2031-06-05 is missing a part — the latest whole one is 2031-06-04']);
    assert.match(said({ latestBackup: null, partialBackup: '2031-06-05' }).detail, /^No night has been saved whole yet/);
    assert.equal(said({ latestBackup: '2031-06-04', partialBackup: null }).state, 'done');
    assert.match(said({ latestBackup: '2031-06-01', partialBackup: null }).detail, /^The latest whole one is 4 days old/);
  }
  assert.equal((await call('GET', '/api/backup/stored', { cookie: nick })).status, 403, 'an admin’s');
  const partRes = await worker.fetch(new Request(`https://aragocor.test/api/backup/stored/${day}/${stored.data.backups[0].files[0].name}`, { headers: { Cookie: adminC } }), env, {});
  assert.equal(partRes.status, 200);
  assert.equal((await partRes.json()).format, 'aragocor-backup');
  assert.equal((await call('GET', `/api/backup/stored/${day}/..%2F..%2Fdocuments%2F1%2Fv1.pdf`, { cookie: adminC })).status, 404, 'only backup parts come out this way');
}

// ---- Setup: every connection, checked from what the system can see ------------
{
  const QUERY_CAP = 45;
  const s = await call('GET', '/api/setup', { cookie: andrew });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.ok(s.queries <= QUERY_CAP, `setup took ${s.queries} queries`);
  const item = (key, data = s.data) => data.items.find((i) => i.key === key);
  assert.deepEqual(s.data.items.map((i) => i.key), ['mail', 'alerts', 'website', 'analytics', 'ads', 'ads_actions', 'backups', 'errors', 'jobs', 'emails', 'passwords', 'chat', 'my_email']);
  assert.equal(item('website').state, 'done', 'the website’s way in was used above');
  assert.equal(item('ads').state, 'warn', 'the script above then went quiet for three days');
  assert.equal(item('backups').state, 'done', 'last night’s parts are in R2');
  assert.equal((await call('PUT', '/api/setup/manual/passwords', { cookie: andrew, body: { done: true } })).status, 403);
  const marked = await call('PUT', '/api/setup/manual/passwords', { cookie: adminC, body: { done: true } });
  assert.equal(item('passwords', marked.data).state, 'done');
  // The script reports the account's conversion actions and auto-tagging; Setup checks them by name.
  const { key } = (await call('GET', '/api/ads/setup', { cookie: shane })).data;
  const pushed = await worker.fetch(new Request('https://aragocor.test/api/ads/sync', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ads-Key': key },
    body: JSON.stringify({ account: { id: '1-2-3', name: 'AragoCor', currency: 'USD', auto_tagging: true, conversion_actions: [
      { name: 'Lead — qualified', type: 'UPLOAD_CLICKS', status: 'ENABLED' },
      { name: 'AragoCor - Sample shipped', type: 'UPLOAD_CLICKS', status: 'ENABLED' },
      { name: 'AragoCor - Quote accepted', type: 'UPLOAD_CLICKS', status: 'ENABLED' },
    ] } }),
  }), env, {});
  assert.equal(pushed.status, 200);
  const after = (await call('GET', '/api/setup', { cookie: andrew })).data;
  assert.equal(item('ads', after).state, 'done', 'it ran just now');
  assert.equal(item('ads_actions', after).state, 'warn');
  assert.match(item('ads_actions', after).detail, /not in Google Ads: “AragoCor - Customer paid”/, 'the renamed one counts; the missing one is named');

  // WP-7: the website's morning check is missed after 26 hours, not two days.
  const checkedAt = raw.prepare(`SELECT value FROM settings WHERE key = 'inbound_checked_at'`).get().value;
  const siteState = async () => item('website', (await call('GET', '/api/setup', { cookie: andrew })).data);
  raw.prepare(`UPDATE settings SET value = datetime('now', '-30 hours') WHERE key = 'inbound_checked_at'`).run();
  assert.deepEqual([(await siteState()).state, (await siteState()).how], ['warn', 'website_quiet']);
  assert.match((await siteState()).detail, /for over a day/);
  raw.prepare(`UPDATE settings SET value = datetime('now', '-20 hours') WHERE key = 'inbound_checked_at'`).run();
  assert.equal((await siteState()).state, 'done', 'one morning is not missed yet');
  raw.prepare(`UPDATE settings SET value = ? WHERE key = 'inbound_checked_at'`).run(checkedAt);
}

// ---- WP-7: knowing when something breaks ---------------------------------------
{
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const { morningJob } = await import(path.join(workerDir, 'src/morning.js'));
  const setupItem = async (key) => (await call('GET', '/api/setup', { cookie: andrew })).data.items.find((i) => i.key === key);
  // A clean slate: what earlier blocks broke on purpose is older than the last
  // alert (a day before it, so a slow second between the two cannot matter).
  raw.prepare(`UPDATE error_log SET at = datetime('now', '-3 days')`).run();
  raw.prepare(`UPDATE job_runs SET started_at = datetime('now', '-3 days'), finished_at = datetime('now', '-3 days')`).run();
  raw.prepare(`UPDATE notifications SET created_at = datetime('now', '-2 days') WHERE event = 'system.problem'`).run();
  assert.equal((await setupItem('errors')).state, 'done');
  assert.equal((await setupItem('jobs')).state, 'warn', 'nothing has run for two days');
  assert.match((await setupItem('jobs')).detail, /have not run since/);

  // A route that throws: the JSON 500, and a row with what was asked for and
  // what went wrong, never the body or the query string.
  failQueryMatching = /INSERT INTO expenses/;
  const broke = await call('POST', '/api/expenses?token=do-not-log-me', { cookie: shane, body: { date: '2031-08-06', vendor: 'SECRET-BODY-TEXT', category: 'Other Operating', amount: 12, purpose: 'x', site_code: 'CA-STK-01' } });
  failQueryMatching = null;
  assert.equal(broke.status, 500);
  assert.deepEqual(broke.data, { error: 'Internal server error' });
  const logged = raw.prepare('SELECT * FROM error_log ORDER BY id DESC LIMIT 1').get();
  assert.deepEqual([logged.method, logged.path, logged.status, logged.message], ['POST', '/api/expenses', 500, 'injected query failure']);
  assert.ok(!JSON.stringify(logged).includes('SECRET-BODY-TEXT') && !JSON.stringify(logged).includes('do-not-log-me'), 'no body, no query string');
  const errorsItem = await setupItem('errors');
  assert.equal(errorsItem.state, 'warn');
  assert.match(errorsItem.detail, /^1 in the last day — the latest: POST \/api\/expenses — injected query failure$/);
  // A refusal the app means (a 4xx) is not an error.
  assert.equal((await call('POST', '/api/expenses', { cookie: shane, body: {} })).status, 400);
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM error_log WHERE at >= datetime('now', '-1 hour')`).get().c, 1);
  // The row itself can fail to go in: the answer is still the JSON 500.
  failQueryMatching = /INSERT INTO expenses|INSERT INTO error_log/;
  const doubleFault = await call('POST', '/api/expenses', { cookie: shane, body: { date: '2031-08-06', vendor: 'V', category: 'Other Operating', amount: 12, purpose: 'x', site_code: 'CA-STK-01' } });
  failQueryMatching = null;
  assert.equal(doubleFault.status, 500);
  assert.deepEqual(doubleFault.data, { error: 'Internal server error' });
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM error_log WHERE at >= datetime('now', '-1 hour')`).get().c, 1);
  // Something thrown that is not an Error gets the same answer, and a row.
  failQueryMatching = /FROM orders WHERE status IN/;
  failQueryThrows = 'a bare string';
  const bare = await call('GET', '/api/dashboard', { cookie: shane });
  failQueryMatching = null;
  failQueryThrows = null;
  assert.equal(bare.status, 500);
  assert.deepEqual(bare.data, { error: 'Internal server error' });
  const bareRow = raw.prepare('SELECT method, path, status, message FROM error_log ORDER BY id DESC LIMIT 1').get();
  assert.deepEqual({ ...bareRow }, { method: 'GET', path: '/api/dashboard', status: 500, message: 'a bare string' });
  // A refusal of the server's own at 500 is recorded (no session key to sign with).
  const sessionSecret = env.JWT_SECRET;
  delete env.JWT_SECRET;
  const noSecret = await call('POST', '/api/auth/login', { body: { username: 'andrew', password: 'andrew123' } });
  env.JWT_SECRET = sessionSecret;
  assert.equal(noSecret.status, 500);
  assert.equal(noSecret.data.error, 'Server is missing JWT_SECRET');
  const secretRow = raw.prepare('SELECT path, status, message FROM error_log ORDER BY id DESC LIMIT 1').get();
  assert.deepEqual({ ...secretRow }, { path: '/api/auth/login', status: 500, message: 'Server is missing JWT_SECRET' });
  // Back to one error for what follows (before the last alert, whatever the clock).
  raw.prepare(`UPDATE error_log SET at = datetime('now', '-3 days') WHERE message IN ('a bare string', 'Server is missing JWT_SECRET')`).run();

  // A failing job is written down with its message, and the next job in the
  // same hour still runs; then whoever ticked "Something failed" hears, once.
  const recipient = await call('POST', '/api/notify/recipients', { cookie: shane, body: { name: 'Ops', email: 'ops@aragocorminerals.example', events: ['system.problem'] } });
  assert.equal(recipient.status, 201, JSON.stringify(recipient.data));
  failQueryMatching = /DELETE FROM login_attempts/;
  queries = 0;
  await runWithEnv(env, () => morningJob(15));
  failQueryMatching = null;
  assert.ok(queries <= 45, `the 15:00 job with a failure took ${queries} queries`);
  const hourRuns = raw.prepare(`SELECT job, ok, message FROM job_runs WHERE finished_at >= datetime('now', '-1 hour') ORDER BY id`).all().map((r) => ({ ...r }));
  assert.deepEqual(hourRuns.map((r) => [r.job, r.ok]), [['login_attempts', 0], ['enquiries', 1], ['digests', 1], ['problems', 1]], JSON.stringify(hourRuns));
  assert.equal(hourRuns[0].message, 'injected query failure');
  const alert = raw.prepare(`SELECT * FROM notifications WHERE event = 'system.problem' ORDER BY id DESC LIMIT 1`).get();
  assert.ok(alert && alert.created_at >= raw.prepare(`SELECT datetime('now', '-1 minute') AS t`).get().t, 'raised');
  assert.equal(alert.subject, 'Something failed: 1 server error and 1 failed job');
  assert.match(alert.body, /The latest: POST \/api\/expenses — injected query failure/);
  assert.match(alert.body, /- Sign-in counters: injected query failure/);
  assert.deepEqual(JSON.parse(alert.to_emails), ['ops@aragocorminerals.example']);
  const jobsItem = await setupItem('jobs');
  assert.equal(jobsItem.state, 'warn');
  assert.equal(jobsItem.how, 'jobs_failed');
  assert.match(jobsItem.detail, /^Sign-in counters failed in the last day: injected query failure$/);
  // At most once an hour, however much more breaks.
  failQueryMatching = /DELETE FROM login_attempts/;
  await runWithEnv(env, () => morningJob(16));
  failQueryMatching = null;
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM notifications WHERE event = 'system.problem' AND created_at >= datetime('now', '-1 hour')`).get().c, 1, 'once an hour');

  // A Google Analytics pull that fails is a failed job, not a quiet success.
  {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const keyJson = JSON.stringify({ type: 'service_account', client_email: 'wp7@test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
    assert.equal((await call('PUT', '/api/marketing/ga/key', { cookie: shane, body: { key_json: keyJson } })).status, 200);
    raw.prepare(`UPDATE sync_runs SET ran_at = datetime('now', '-3 days') WHERE source = 'ga4'`).run();
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => (String(url).includes('googleapis.com') ? new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }) : realFetch(url, opts));
    try {
      await runWithEnv(env, () => morningJob(14));
    } finally {
      globalThis.fetch = realFetch;
    }
    const pull = raw.prepare(`SELECT ok, message FROM job_runs WHERE job = 'ga4' ORDER BY id DESC LIMIT 1`).get();
    assert.equal(pull.ok, 0, JSON.stringify(pull));
    assert.ok(pull.message, 'with the reason the pull gave');
    assert.equal((await call('DELETE', '/api/marketing/ga/key', { cookie: shane })).status, 200);
  }

  // The optional heartbeat: after the night's jobs, only when every one ran
  // and none failed since the last heartbeat.
  const { DAILY_JOBS } = await import(path.join(workerDir, 'src/problems.js'));
  const pinged = [];
  let answer = 200;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { if (String(url).startsWith('https://hc.example/')) { pinged.push(String(url)); return new Response('OK', { status: answer }); } return realFetch(url, opts); };
  env.HEARTBEAT_URL = 'https://hc.example/ping/abc';
  const lastHeartbeat = () => raw.prepare(`SELECT ok, message FROM job_runs WHERE job = 'heartbeat' ORDER BY id DESC LIMIT 1`).get();
  try {
    await runWithEnv(env, () => morningJob(16));
    assert.equal(pinged.length, 0, 'not after a day with a failure');
    assert.match(lastHeartbeat().message, /^not sent: \d+ jobs? failed since the last heartbeat$/);
    raw.prepare(`UPDATE job_runs SET finished_at = datetime('now', '-2 days') WHERE ok = 0`).run();
    await runWithEnv(env, () => morningJob(16));
    assert.equal(pinged.length, 0, 'nor when a nightly job left no trace (a run the runtime stopped writes nothing)');
    assert.match(lastHeartbeat().message, /^not sent: .*Nightly backup, part 1 of \d.* did not run in the last day$/);
    for (const job of DAILY_JOBS) raw.prepare(`INSERT INTO job_runs (job, started_at, finished_at, ok) VALUES (?, datetime('now', '-3 hours'), datetime('now', '-3 hours'), 1)`).run(job);
    await runWithEnv(env, () => morningJob(16));
    assert.deepEqual(pinged, ['https://hc.example/ping/abc'], 'sent once every nightly job ran and none failed');
    assert.equal(lastHeartbeat().message, 'sent');
    await runWithEnv(env, () => morningJob(15));
    assert.equal(pinged.length, 1, 'only after the night’s last job');
    // A heartbeat the monitor does not take is itself a failed job.
    answer = 500;
    await runWithEnv(env, () => morningJob(16));
    assert.deepEqual({ ...lastHeartbeat() }, { ok: 0, message: 'the heartbeat address answered 500' });
  } finally {
    globalThis.fetch = realFetch;
    delete env.HEARTBEAT_URL;
  }

  // Writing the runs down can fail too; the scheduled handler still ends well.
  failQueryMatching = /INSERT INTO job_runs/;
  const waits = [];
  await worker.scheduled({ scheduledTime: Date.parse('2031-01-01T03:00:00Z') }, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  failQueryMatching = null;

  // A clean day: both checks tick.
  raw.prepare(`UPDATE error_log SET at = datetime('now', '-2 days')`).run();
  raw.prepare(`UPDATE job_runs SET finished_at = datetime('now', '-2 days') WHERE ok = 0`).run();
  assert.equal((await setupItem('errors')).state, 'done');
  assert.equal((await setupItem('jobs')).state, 'done', JSON.stringify(await setupItem('jobs')));
  // A daily job that did not run in the last day is named, with its own How.
  raw.prepare(`UPDATE job_runs SET finished_at = datetime('now', '-2 days') WHERE job = 'ga4'`).run();
  const missedItem = await setupItem('jobs');
  assert.match(missedItem.detail, /^Google Analytics pull did not run in the last day$/);
  assert.equal(missedItem.how, 'jobs_missing');
  // And it is said by email, once, in the hour after the run it missed.
  const alerts = () => raw.prepare(`SELECT COUNT(*) c FROM notifications WHERE event = 'system.problem'`).get().c;
  raw.prepare(`UPDATE notifications SET created_at = datetime('now', '-2 hours') WHERE event = 'system.problem'`).run();
  raw.prepare(`UPDATE job_runs SET finished_at = datetime('now', '-1500 minutes') WHERE job = 'ga4'`).run();
  const alertsBefore = alerts();
  await runWithEnv(env, () => morningJob(3));
  const missedAlert = raw.prepare(`SELECT subject, body FROM notifications WHERE event = 'system.problem' ORDER BY id DESC LIMIT 1`).get();
  assert.equal(alerts(), alertsBefore + 1);
  assert.equal(missedAlert.subject, 'Something failed: 1 job that did not run');
  assert.match(missedAlert.body, /Due in the last hour and did not run: Google Analytics pull\./);
  raw.prepare(`UPDATE notifications SET created_at = datetime('now', '-2 hours') WHERE event = 'system.problem'`).run();
  raw.prepare(`UPDATE job_runs SET finished_at = datetime('now', '-1560 minutes') WHERE job = 'ga4'`).run();
  await runWithEnv(env, () => morningJob(3));
  assert.equal(alerts(), alertsBefore + 1, 'said once, not every hour after');

  // Migration 0006 ticks the new alert for the people already listed who hear
  // about anything: appended, once, and never over a list it cannot read.
  {
    const { readFileSync } = await import('node:fs');
    const m6 = readFileSync(path.join(workerDir, 'migrations/0006_system_problem_alert.sql'), 'utf8');
    raw.prepare(`INSERT INTO notify_recipients (name, email, events, active) VALUES
      ('Before', 'before@aragocorminerals.example', '["lead.new","quote.sent"]', 1), ('Odd', 'odd@aragocorminerals.example', 'not json', 1),
      ('Quiet', 'quiet@aragocorminerals.example', '[]', 1), ('Gone', 'gone@aragocorminerals.example', '["lead.new"]', 0)`).run();
    raw.exec(m6);
    raw.exec(m6);
    const eventsOf = (email) => raw.prepare('SELECT events FROM notify_recipients WHERE email = ?').get(email).events;
    assert.deepEqual(JSON.parse(eventsOf('before@aragocorminerals.example')), ['lead.new', 'quote.sent', 'system.problem'], 'appended once, nothing else changed');
    assert.deepEqual(JSON.parse(eventsOf('ops@aragocorminerals.example')), ['system.problem'], 'a list that has it is left alone');
    assert.equal(eventsOf('odd@aragocorminerals.example'), 'not json', 'a list it cannot read is not touched');
    assert.equal(eventsOf('quiet@aragocorminerals.example'), '[]', 'someone who hears about nothing is not signed up');
    assert.deepEqual(JSON.parse(eventsOf('gone@aragocorminerals.example')), ['lead.new'], 'an entry switched off is left as it is');
  }

  // The error log keeps its newest 1,000 rows (the housekeeping, at midnight UTC).
  const insertError = raw.prepare(`INSERT INTO error_log (at, method, path, status, message) VALUES (datetime('now', '-3 days'), 'GET', '/api/old', 500, ?)`);
  for (let i = 0; i < 1005; i++) insertError.run(`old ${i}`);
  const newestId = raw.prepare('SELECT MAX(id) AS id FROM error_log').get().id;
  await runWithEnv(env, () => morningJob(0));
  assert.equal(raw.prepare('SELECT COUNT(*) c FROM error_log').get().c, 1000);
  assert.equal(raw.prepare('SELECT MAX(id) AS id FROM error_log').get().id, newestId, 'the newest are the ones kept');
  assert.match(raw.prepare(`SELECT message FROM job_runs WHERE job = 'housekeeping' ORDER BY id DESC LIMIT 1`).get().message, /old error rows removed/);
}

// ---- WP-8: the inbound key moved; nothing secret in a backup ------------------
// Migration 0007 copies a key still in settings into connection_keys, once,
// and leaves the settings row (a rolled-back Worker still finds it there).
const liveInboundKey = raw.prepare(`SELECT value FROM connection_keys WHERE name = 'inbound_key'`).get().value;
{
  const m7 = fs.readFileSync(path.join(workerDir, 'migrations/0007_inbound_key_to_connection_keys.sql'), 'utf8');
  raw.prepare(`DELETE FROM connection_keys WHERE name = 'inbound_key'`).run();
  raw.prepare(`INSERT INTO settings (key, value) VALUES ('inbound_key', 'legacy-inbound-key-from-settings')`).run();
  raw.exec(m7);
  raw.exec(m7);
  assert.equal(raw.prepare(`SELECT value FROM connection_keys WHERE name = 'inbound_key'`).get().value, 'legacy-inbound-key-from-settings', 'copied');
  assert.equal(raw.prepare(`SELECT value FROM settings WHERE key = 'inbound_key'`).get().value, 'legacy-inbound-key-from-settings', 'and left where it was');
  raw.prepare(`UPDATE connection_keys SET value = ? WHERE name = 'inbound_key'`).run(liveInboundKey);
  raw.exec(m7);
  assert.equal(raw.prepare(`SELECT value FROM connection_keys WHERE name = 'inbound_key'`).get().value, liveInboundKey, 'a key already moved is not overwritten');
}

// ---- The website's files and history: found each night, copied, checked ----
// A stand-in website (WEBSITE_URL) with three pages: what the pages use is
// found (and only that: not another site's, not SVG, not a comment or a
// script's string), copied a batch at a time, served back, and kept when the
// website changes or drops a file.
{
  const QUERY_CAP = 45;
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const { morningJob } = await import(path.join(workerDir, 'src/morning.js'));
  const websiteMod = await import(path.join(workerDir, 'src/website.js'));
  const audit = await import(path.join(workerDir, 'src/site-audit.js'));
  const SITE = 'https://site.test';

  // One page, read the way the check reads it: what it has, what it misses,
  // what that costs of its 100. Comments and scripts hold nothing of the page's.
  const whole = `<!doctype html><html lang="en"><head><title>Aragonite for glass batch feed | AragoCor</title>
    <meta name="description" content="GL-CAL oolitic aragonite for glass: 96% calcium carbonate, low iron, one particle size for batch feed.">
    <meta name="viewport" content="width=device-width, initial-scale=1"><link rel="canonical" href="https://site.test/glass">
    <meta property="og:image" content="https://site.test/og.png"><script type="application/ld+json">{"@type":"Product"}</script></head>
    <body><h1>Glass &amp; batch feed</h1><img src="/a.jpg" alt=""><p>${'aragonite '.repeat(160)}</p></body></html>`;
  const facts = await audit.pageFacts(whole);
  assert.deepEqual([facts.title, facts.h1, facts.words], ['Aragonite for glass batch feed | AragoCor', 'Glass & batch feed', 164]);
  assert.deepEqual(audit.issuesOf(facts, { ms: 300, bytes: 20000 }), [], 'a page with everything');
  assert.equal(audit.scoreOf([]), 100);
  const bare = await audit.pageFacts('<html><body><h1>One</h1><h1>Two</h1><img src="/x.jpg"><!-- <title>Hidden</title><h1>Hidden</h1> --><script>var t = "<h1>not one</h1>";</script></body></html>');
  assert.deepEqual([bare.title, bare.h1s, bare.img_no_alt], [null, 2, 1]);
  assert.deepEqual(audit.issuesOf(bare, { ms: 3000, bytes: 300 * 1024 }), [
    'no_title', 'no_description', 'many_h1', 'no_viewport', 'img_no_alt', 'no_canonical', 'no_og_image', 'no_structured_data', 'no_lang', 'thin', 'heavy', 'slow',
  ]);
  assert.equal(audit.scoreOf(['no_title', 'no_description', 'thin']), 60);
  assert.equal(audit.scoreOf(['not_ok']), 0);
  assert.ok(audit.issuesOf(await audit.pageFacts('<meta name="robots" content="noindex, follow">')).includes('noindex'));
  assert.deepEqual(audit.issuesOf(await audit.pageFacts('<title>AragoCor</title>')).slice(0, 2), ['title_short', 'no_description']);
  env.WEBSITE_URL = SITE;
  const files = new Map();
  const put = (p, n = 1) => files.set(p, { bytes: Buffer.from(`${p} version ${n}. `.repeat(20)), etag: `"${p}-${n}"` });
  const TDS = '/resources/tds-ag-001-ag-cal-agricultural-calcium.pdf';
  for (const p of [
    '/assets/og-card.png', '/assets/hero-ocean.jpg', '/assets/hero-ocean.webp', '/images/hero-poster.jpg', '/videos/hero.mp4', '/videos/hero.webm',
    '/resources/aragocor-agriculture-brochure.pdf', '/images/brochures/aragocor-agriculture-brochure.jpg',
    '/assets/ind-glass.webp', '/assets/ind-glass.jpg', '/assets/ind-water.jpg', TDS, '/assets/process-qc.jpg', '/assets/ind-aquaculture.jpg', '/assets/ind-construction.jpg',
    '/resources/aragonite-vs-limestone-technical-brief.pdf', '/images/apple-touch-icon-aragocor-v4.png', '/assets/contact-droplet.jpg',
  ]) put(p);
  files.set('/resources/huge-catalogue.pdf', { bytes: Buffer.from('%PDF-1.7 said to be huge'), etag: '"huge"', declared: 30 * 1024 * 1024 });
  let homeTitle = 'AragoCor Minerals';
  const home = (extra = '') => `<!doctype html><html><head><title>${homeTitle}</title>
    <meta property="og:image" content="https://www.site.test/assets/og-card.png">
    <link rel="icon" href="/favicon.svg"></head><body>
    <img src="/assets/hero-ocean.jpg?v=3" alt="The ocean at dawn" srcset="/assets/hero-ocean.webp 1x, /assets/hero-ocean.jpg 2x">
    <video autoplay muted poster="/images/hero-poster.jpg"><source src="/videos/hero.mp4" type="video/mp4"><source src="/videos/hero.webm" type="video/webm"></video>
    <img src="https://cdn.elsewhere.example/badge.png" alt="Not ours">
    <img src="/assets/aragocor-logo.svg" alt="Logo">
    <!-- <img src="/assets/old-banner.jpg"> -->
    <script>document.write('<img src="/assets/from-script.jpg">')</script>
    <a href="/resources/aragocor-agriculture-brochure.pdf">Brochure</a>
    <img src="/images/brochures/aragocor-agriculture-brochure.jpg" alt="">${extra}
    </body></html>`;
  const products = (tds = true) => `<picture><source srcset="/assets/ind-glass.webp" type="image/webp"><img src="/assets/ind-glass.jpg" alt="Glass &amp; ceramics"></picture>
    <img data-src="/assets/ind-water.jpg" alt="Water treatment">${tds ? `<a href="${TDS}">Data sheet</a>` : ''}
    <img src="/assets/process-qc.jpg" alt=""><img src="/assets/ind-aquaculture.jpg"><img src='/assets/ind-construction.jpg' alt='Cement and concrete'>`;
  const resources = (tds = true) => `${tds ? `<a href="${TDS}">Data sheet</a>` : ''}<a href="/resources/aragonite-vs-limestone-technical-brief.pdf">Brief</a>
    <a href="/resources/huge-catalogue.pdf">Catalogue</a><a href="/contact">Contact</a>
    <link rel="apple-touch-icon" href="/images/apple-touch-icon-aragocor-v4.png">`;
  const pages = { '/': home(), '/products': products(), '/resources': resources() };
  const pageStatus = {};
  let sitemapStatus = 200;
  let sitemapIndex = false;
  const strangers = [];
  const realFetch = globalThis.fetch;
  // What fetch hands back after following a redirect: the address it ended at.
  const landedAt = (res, url) => { Object.defineProperty(res, 'url', { value: url }); return res; };
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    if (u.host !== 'site.test' && u.host !== 'www.site.test') { strangers.push(u.href); return new Response('no', { status: 404 }); }
    if (u.pathname === '/sitemap.xml' && sitemapIndex) {
      return new Response(`<?xml version="1.0"?><sitemapindex><sitemap><loc>${SITE}/sitemap-pages.xml</loc></sitemap></sitemapindex>`);
    }
    if (u.pathname === '/sitemap.xml' || u.pathname === '/sitemap-pages.xml') {
      const locs = Object.keys(pages).map((p) => `<url><loc>${SITE}${p}</loc></url>`).join('');
      return new Response(`<?xml version="1.0"?><urlset>${locs}<url><loc>https://elsewhere.example/</loc></url></urlset>`, { status: sitemapStatus });
    }
    if (pages[u.pathname] !== undefined) return new Response(pages[u.pathname], { status: pageStatus[u.pathname] || 200, headers: { 'Content-Type': 'text/html' } });
    const f = files.get(u.pathname);
    if (!f) return new Response('not found', { status: 404 });
    if (f.status) return new Response('broken', { status: f.status });
    if (f.elsewhere) return landedAt(new Response(f.bytes), 'https://cdn.elsewhere.example/moved.jpg');
    // A long film sent a piece at a time, with no size given.
    if (f.stream) {
      if (opts.method === 'HEAD') return new Response(null, { headers: { ETag: f.etag } });
      let sent = 0;
      return new Response(new ReadableStream({
        pull(controller) {
          if (sent >= f.stream) return controller.close();
          controller.enqueue(new Uint8Array(1024 * 1024));
          sent += 1024 * 1024;
        },
      }), { headers: { ETag: f.etag } });
    }
    const headers = { 'Content-Length': String(f.declared || f.bytes.length), ETag: f.etag };
    return new Response(opts.method === 'HEAD' ? null : f.bytes, { headers });
  };
  const lastRun = (job) => raw.prepare('SELECT ok, message FROM job_runs WHERE job = ? ORDER BY id DESC LIMIT 1').get(job);
  // The files' part of the check's message (the pages' part is checked in
  // "The website's history").
  const filesSaid = (m) => String(m).replace(/ \(score \d+\)/, '').replace(/; \d+ changes? written down.*$/, '');
  const ranWith = (job) => { const r = lastRun(job); return { ok: r.ok, message: filesSaid(r.message) }; };
  const row = (p) => raw.prepare('SELECT * FROM site_files WHERE path = ?').get(p);
  const fileOf = async (id, query = '', headers = {}) => worker.fetch(new Request(`https://aragocor.test/api/website/files/${id}/file${query}`, { headers: { Cookie: andrew, ...headers } }), env, {});
  // A file sent with the code waits out the website's hour, and an hour that
  // copies the website's files (item 29).
  const waitsOut = sendWithCode();
  const importsBefore = importRuns();
  try {
    // The nightly check: 18 files found, the first 12 copied.
    queries = 0;
    await runWithEnv(env, () => morningJob(websiteMod.WEBSITE_HOUR));
    assert.ok(queries <= QUERY_CAP, `the website check took ${queries} queries`);
    assert.deepEqual(ranWith('website'), { ok: 1, message: '3 pages, 18 files (18 new, 0 changed, 0 gone); copied 12; 6 waiting' });
    const paths = raw.prepare('SELECT path FROM site_files ORDER BY path').all().map((r) => r.path);
    assert.equal(paths.length, 18);
    // The pages, checked: each page, the night's score, and a first line of history.
    const checkedPages = () => Object.fromEntries(raw.prepare('SELECT * FROM site_pages').all().map((r) => [r.path, r]));
    assert.deepEqual(Object.keys(checkedPages()).sort(), ['/', '/products', '/resources']);
    assert.equal(checkedPages()['/'].title, 'AragoCor Minerals');
    assert.ok(JSON.parse(checkedPages()['/products'].issues).includes('no_title'));
    const firstAudit = raw.prepare('SELECT * FROM site_audits ORDER BY id DESC LIMIT 1').get();
    assert.deepEqual([firstAudit.pages, firstAudit.files], [3, 18]);
    assert.equal(firstAudit.score, Math.round(Object.values(checkedPages()).reduce((t, p) => t + p.score, 0) / 3), 'the site’s score: its pages’ average');
    const historyFrom = (id) => raw.prepare(`SELECT kind, path, title, detail FROM site_changes WHERE source = 'check' AND id > ? ORDER BY id`).all(id).map((r) => ({ ...r }));
    const lastChange = () => raw.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM site_changes').get().id;
    const first = historyFrom(0);
    assert.equal(first.length, 1, 'a first check is one line, not a line a page');
    assert.match(first[0].title, new RegExp(`^First check of the website: 3 pages, 18 files, score ${firstAudit.score}$`));
    assert.match(lastRun('website').message, new RegExp(`^3 pages \\(score ${firstAudit.score}\\), 18 files .*; 1 change written down$`));
    for (const p of ['/favicon.svg', '/assets/aragocor-logo.svg', '/assets/old-banner.jpg', '/assets/from-script.jpg', '/badge.png']) assert.ok(!paths.includes(p), `${p} is not taken`);
    assert.equal(row('/assets/hero-ocean.jpg').title, 'The ocean at dawn', 'named by the website’s own description');
    assert.equal(row('/assets/ind-glass.jpg').title, 'Glass & ceramics');
    assert.equal(row('/assets/ind-glass.webp').title, 'Industry: glass', 'or by its file name');
    assert.equal(row(TDS).title, 'TDS-AG-001 · AG-CAL agricultural calcium');
    assert.equal(row('/images/apple-touch-icon-aragocor-v4.png').title, 'Apple touch icon AragoCor');
    assert.deepEqual(JSON.parse(row(TDS).pages), ['/products', '/resources'], 'with every page that uses it');
    assert.equal(row('/assets/ind-water.jpg').status, 'copied', 'a lazy image (data-src) too');
    assert.equal(row('/assets/og-card.png').status, 'copied', 'and the sharing image, from the www address');
    assert.equal(row('/assets/og-card.png').changed_at, null, 'a first copy is not a change');
    assert.equal(websiteMod.titleFor('/assets/100%.jpg'), '100%', 'a stray % in a name is kept, not a failed check');
    assert.equal(websiteMod.groupOf('/assets/silicone-seal.jpg', 'image'), 'photo', 'silicone is not an icon');
    assert.equal(websiteMod.groupOf('/assets/aragocor-logo.png', 'image'), 'logo');
    const hero = row('/assets/hero-ocean.jpg');
    assert.match(hero.r2_key, /^website\/[0-9a-f]{64}\.jpg$/);
    assert.deepEqual(objects.get(hero.r2_key).bytes, files.get('/assets/hero-ocean.jpg').bytes, 'the bytes, as the website has them');
    assert.equal(objects.get(hero.r2_key).contentType, 'image/jpeg');
    assert.equal(raw.prepare('SELECT COUNT(*) c FROM site_file_versions').get().c, 12);

    // Another hour copies the rest, 12 at a time; nothing waiting, nothing runs.
    queries = 0;
    await runWithEnv(env, () => morningJob(13));
    assert.ok(queries <= QUERY_CAP, `the 13:00 jobs with copying took ${queries} queries`);
    assert.equal(lastRun('website_files').message, 'copied 5, 1 too large to copy; 0 waiting');
    assert.equal(importRuns(), importsBefore, 'no file onto Assets beside the website check or its copying');
    assert.equal(await copyWithCode(), `${waitsOut.filename} added to Smoke`);
    assert.equal(await runWithEnv(env, () => websiteMod.hasWaiting()), false);
    assert.deepEqual(
      [row('/resources/huge-catalogue.pdf').status, row('/resources/huge-catalogue.pdf').r2_key], ['too_large', null],
      'over 25 MB: left on the website'
    );

    // The list and the files, for anyone signed in.
    assert.equal((await call('GET', '/api/website/files')).status, 401);
    const list = await call('GET', '/api/website/files', { cookie: andrew });
    assert.equal(list.status, 200);
    assert.ok(list.queries <= QUERY_CAP);
    assert.equal(list.data.site, SITE);
    assert.equal(list.data.checked.ok, 1);
    const listed = Object.fromEntries(list.data.files.map((f) => [f.path, f]));
    assert.equal(list.data.files.length, 18);
    assert.deepEqual(
      [TDS, '/resources/aragocor-agriculture-brochure.pdf', '/resources/aragonite-vs-limestone-technical-brief.pdf', '/images/brochures/aragocor-agriculture-brochure.jpg',
        '/images/apple-touch-icon-aragocor-v4.png', '/videos/hero.webm', '/assets/process-qc.jpg'].map((p) => listed[p].group),
      ['tds', 'brochure', 'paper', 'cover', 'logo', 'video', 'photo']
    );
    assert.deepEqual(listed['/assets/hero-ocean.jpg'].pages, ['/']);
    assert.equal(listed['/assets/hero-ocean.jpg'].versions.length, 1);
    const heroId = listed['/assets/hero-ocean.jpg'].id;
    const heroBytes = files.get('/assets/hero-ocean.jpg').bytes;
    const opened = await fileOf(heroId);
    assert.equal(opened.status, 200);
    assert.equal(opened.headers.get('content-type'), 'image/jpeg');
    assert.equal(opened.headers.get('content-disposition'), 'inline; filename="hero-ocean.jpg"');
    assert.deepEqual(Buffer.from(await opened.arrayBuffer()), heroBytes);
    assert.match((await fileOf(heroId, '?download=1')).headers.get('content-disposition'), /^attachment;/);
    const part = await fileOf(heroId, '', { Range: 'bytes=0-3' });
    assert.equal(part.status, 206, 'a byte range, the way a video is played');
    assert.equal(part.headers.get('content-range'), `bytes 0-3/${heroBytes.length}`);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), heroBytes.subarray(0, 4));
    const tail = await fileOf(heroId, '', { Range: 'bytes=-5' });
    assert.deepEqual(Buffer.from(await tail.arrayBuffer()), heroBytes.subarray(heroBytes.length - 5));
    const past = await fileOf(heroId, '', { Range: 'bytes=10-99999999' });
    assert.equal(past.headers.get('content-range'), `bytes 10-${heroBytes.length - 1}/${heroBytes.length}`, 'cut to the end of the file');
    assert.equal((await fileOf(heroId, '', { Range: `bytes=${heroBytes.length}-` })).status, 416);
    const notCopied = await fileOf(listed['/resources/huge-catalogue.pdf'].id);
    assert.equal(notCopied.status, 404);
    assert.match((await notCopied.json()).error, /^Not copied yet/);
    assert.equal((await fileOf(99999)).status, 404);
    // Checking and copying by hand are a manager's.
    assert.equal((await call('POST', '/api/website/check', { cookie: andrew })).status, 403);
    assert.equal((await call('POST', '/api/website/copy', { cookie: andrew })).status, 403);

    // The website changes: a new photo in the old one's place, a new version
    // tag on unchanged bytes, and the data sheet taken off both pages. The new
    // photo is a new version, the old copy stays; the same bytes are not a
    // version; the data sheet has gone, and its copy stays.
    put('/assets/hero-ocean.jpg', 2);
    files.get('/assets/og-card.png').etag = '"og-card-retagged"';
    pages['/products'] = products(false);
    pages['/resources'] = resources(false);
    const oldKey = hero.r2_key;
    homeTitle = 'AragoCor Minerals — oolitic aragonite from the Bahamas';
    pages['/'] = home();
    let mark = lastChange();
    const byHand = await call('POST', '/api/website/check', { cookie: shane });
    assert.equal(byHand.status, 200, JSON.stringify(byHand.data));
    assert.equal(filesSaid(byHand.data.message), '3 pages, 17 files (0 new, 2 changed, 1 gone); copied 1, 1 unchanged; 0 waiting');
    assert.equal(lastRun('website').message, byHand.data.message, 'written down like the night’s');
    const seen = historyFrom(mark);
    const said = (kind, p) => seen.find((c) => c.kind === kind && (p === undefined || c.path === p));
    assert.equal(said('title', '/').detail, '“AragoCor Minerals” → “AragoCor Minerals — oolitic aragonite from the Bahamas”');
    assert.ok(said('content', '/products') && said('content', '/resources'), 'the data sheet link went from both pages');
    assert.equal(said('content', '/'), undefined, 'the title is not the page’s text');
    assert.equal(said('file_changed').title, '2 files changed on the website');
    assert.equal(said('file_gone').detail, TDS);
    assert.ok(checkedPages()['/'].changed_at === null && checkedPages()['/products'].changed_at, 'a page’s text change is dated');
    const hero2 = row('/assets/hero-ocean.jpg');
    assert.notEqual(hero2.r2_key, oldKey);
    assert.ok(hero2.changed_at, 'marked as changed');
    assert.ok(objects.has(oldKey), 'the earlier copy stays');
    assert.equal(raw.prepare('SELECT COUNT(*) c FROM site_file_versions WHERE file_id = ?').get(heroId).c, 2);
    assert.equal(raw.prepare('SELECT COUNT(*) c FROM site_file_versions WHERE file_id = ?').get(row('/assets/og-card.png').id).c, 1, 'the same bytes are not a new version');
    const versions = (await call('GET', '/api/website/files', { cookie: andrew })).data.files.find((f) => f.id === heroId).versions;
    assert.equal(versions.length, 2);
    assert.deepEqual(versions.map((v) => v.current), [true, false], 'the website’s file now, first');
    assert.deepEqual(Buffer.from(await (await fileOf(heroId, `?version=${versions[1].id}`)).arrayBuffer()), heroBytes, 'the earlier version, still there');
    const earlierPart = await fileOf(heroId, `?version=${versions[1].id}`, { Range: 'bytes=0-9' });
    assert.equal(earlierPart.status, 206);
    assert.deepEqual(Buffer.from(await earlierPart.arrayBuffer()), heroBytes.subarray(0, 10));
    assert.deepEqual(Buffer.from(await (await fileOf(heroId)).arrayBuffer()), files.get('/assets/hero-ocean.jpg').bytes, 'the latest by default');
    assert.equal((await fileOf(heroId, '?version=abc')).status, 404);
    const tds = row(TDS);
    assert.ok(tds.gone_at, 'off the website');
    assert.equal((await fileOf(tds.id)).status, 200, 'and still here');

    // A page that does not load: a failed check, and nothing on it marked as
    // gone. A file the website will not send is a failed copy, tried again.
    pageStatus['/products'] = 500;
    mark = lastChange();
    pages['/'] = home('<img src="/assets/contact-droplet.jpg" alt="A drop of water">');
    files.get('/assets/contact-droplet.jpg').status = 500;
    queries = 0;
    await runWithEnv(env, () => morningJob(websiteMod.WEBSITE_HOUR));
    assert.ok(queries <= QUERY_CAP, `a failing website check took ${queries} queries`);
    const failed = lastRun('website');
    assert.equal(failed.ok, 0);
    assert.match(filesSaid(failed.message), /^1 of 3 pages did not load \(\/products answered 500\); 3 pages, 12 files \(1 new, 0 changed, 0 gone\); copied 0, 1 failed; 0 waiting$/);
    assert.equal(row('/assets/ind-water.jpg').gone_at, null, 'not gone: its page did not load');
    assert.deepEqual([row('/assets/contact-droplet.jpg').status, row('/assets/contact-droplet.jpg').error], ['failed', 'the website answered 500']);
    // Back to normal, the data sheet back on its page.
    const whileDown = historyFrom(mark);
    assert.ok(whileDown.find((c) => c.kind === 'issue' && c.title === 'New on /products: Did not load' && c.detail === 'It answered 500'));
    assert.equal(whileDown.filter((c) => c.path === '/products').length, 1, 'one line: it did not load (not every check it passed before, fixed)');
    assert.ok(JSON.parse(checkedPages()['/products'].issues).includes('no_title'), 'what it was missing when it last loaded is kept');
    assert.equal(whileDown.find((c) => c.kind === 'page_gone'), undefined, 'nothing is gone when a page did not load');
    assert.deepEqual([checkedPages()['/products'].status, checkedPages()['/products'].score], [500, 0]);
    assert.ok(checkedPages()['/products'].text_hash, 'what the page said is kept');
    delete pageStatus['/products'];
    pages['/products'] = products(); // changed while it was down
    mark = lastChange();
    delete files.get('/assets/contact-droplet.jpg').status;
    pages['/resources'] = resources();
    await runWithEnv(env, () => morningJob(websiteMod.WEBSITE_HOUR));
    assert.deepEqual(ranWith('website'), { ok: 1, message: '3 pages, 19 files (0 new, 0 changed, 0 gone, 1 back); copied 1; 0 waiting' });
    const backUp = historyFrom(mark).filter((c) => c.path === '/products');
    assert.deepEqual(backUp.map((c) => [c.kind, c.title]), [['fixed', 'Fixed on /products: Did not load'], ['content', 'Content changed on /products']],
      'back: said once, with what changed while it was down, and nothing else');
    assert.equal(row(TDS).gone_at, null, 'back on the website');
    assert.ok(row(TDS).was_gone_at, 'and when it had gone is kept');
    assert.equal(row('/assets/contact-droplet.jpg').status, 'copied');

    // The website goes back to the first photo; a long film comes with no size
    // given; a file is sent from another site; a name has a stray %; and the
    // sitemap becomes an index of sitemaps.
    put('/assets/hero-ocean.jpg', 1);
    files.set('/videos/long-film.mp4', { stream: 26 * 1024 * 1024, etag: '"long"' });
    files.set('/assets/moved.jpg', { bytes: Buffer.from('moved'), etag: '"moved"', elsewhere: true });
    put('/assets/100%25.jpg');
    pages['/'] = home('<img src="/assets/contact-droplet.jpg" alt="A drop of water"><video src="/videos/long-film.mp4"></video><img src="/assets/moved.jpg" alt="Moved"><img src="/assets/100%25.jpg" alt="">');
    sitemapIndex = true;
    queries = 0;
    await runWithEnv(env, () => morningJob(websiteMod.WEBSITE_HOUR));
    assert.ok(queries <= QUERY_CAP, `the website check took ${queries} queries`);
    assert.deepEqual(ranWith('website'), { ok: 1, message: '3 pages, 22 files (3 new, 1 changed, 0 gone); copied 2, 1 too large to copy, 1 failed; 0 waiting' });
    assert.deepEqual([row('/videos/long-film.mp4').status, row('/videos/long-film.mp4').r2_key], ['too_large', null], 'given up on past 25 MB, size or no size');
    assert.deepEqual([row('/assets/moved.jpg').status, row('/assets/moved.jpg').error], ['failed', 'the website sends it from another site']);
    assert.equal(row('/assets/100%25.jpg').title, '100%', 'named, and copied');
    assert.equal(row('/assets/100%25.jpg').status, 'copied');
    const reverted = (await call('GET', '/api/website/files', { cookie: andrew })).data.files.find((f) => f.id === heroId);
    assert.equal(reverted.versions.length, 2, 'going back is not a third version');
    assert.equal(reverted.versions[0].id, versions[1].id, 'the first photo is the website’s file again, and listed first');
    assert.deepEqual([reverted.versions[0].current, !!reverted.versions[0].last_copied_at, reverted.versions[1].current], [true, true, false]);
    assert.deepEqual(Buffer.from(await (await fileOf(heroId)).arrayBuffer()), heroBytes);
    // Pages that all load but show nothing: nothing is marked gone.
    const saved = { ...pages };
    for (const p of Object.keys(pages)) pages[p] = '<p>Down for maintenance</p>';
    await runWithEnv(env, () => morningJob(websiteMod.WEBSITE_HOUR));
    assert.match(filesSaid(lastRun('website').message), /^3 pages, 0 files \(0 new, 0 changed, 0 gone\)/);
    assert.equal(raw.prepare('SELECT COUNT(*) c FROM site_files WHERE gone_at IS NOT NULL').get().c, 0);
    Object.assign(pages, saved);
    sitemapIndex = false;
    // The history page: the repository's past added once, the pages, the
    // nights, and the enquiries and visitors to read them against.
    const HISTORY = JSON.parse(fs.readFileSync(path.join(workerDir, 'src/site-history.json'), 'utf8'));
    assert.equal((await call('GET', '/api/website/history')).status, 401);
    const hist = await call('GET', '/api/website/history', { cookie: andrew });
    assert.equal(hist.status, 200);
    assert.ok(hist.queries <= QUERY_CAP, `the history took ${hist.queries} queries`);
    const pastOf = (h) => h.data.changes.filter((c) => c.source === 'repo' || c.source === 'audit');
    assert.equal(pastOf(hist).length, HISTORY.length, 'the website’s past, from its repository');
    assert.equal(pastOf(await call('GET', '/api/website/history', { cookie: andrew })).length, HISTORY.length, 'added once');
    assert.ok(hist.data.changes.find((c) => c.ref === 'pr:12' && c.url === 'https://github.com/jlerner1965/aragocor-site/pull/12'));
    assert.deepEqual(hist.data.pages.map((p) => p.path), ['/', '/products', '/resources']);
    assert.ok(Array.isArray(hist.data.pages[0].issues));
    assert.equal(hist.data.audits.length, raw.prepare('SELECT COUNT(*) c FROM site_audits').get().c);
    assert.equal(hist.data.issue_labels.no_title, 'No page title');
    assert.ok(hist.data.enquiries.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.n > 0), 'website enquiries by day');
    assert.equal(hist.data.repo, undefined);
    for (const c of hist.data.changes.slice(0, -1)) assert.ok(c.at >= hist.data.changes[hist.data.changes.indexOf(c) + 1].at, 'newest first');

    // A note of what someone changed: anyone signed in; edited by whoever
    // wrote it or a manager; a full address comes down to its page.
    const { today } = await import(path.join(workerDir, 'src/validate.js'));
    const logged = await call('POST', '/api/website/history/notes', { cookie: andrew, body: {
      title: 'New glass page with the GL-CAL data sheet', detail: 'Glass buyers asked for the batch chemistry', path: 'https://www.aragocorminerals.com/industries/glass', day: today(),
    } });
    assert.equal(logged.status, 201, JSON.stringify(logged.data));
    const noteRow = raw.prepare('SELECT * FROM site_changes WHERE id = ?').get(logged.data.id);
    assert.deepEqual([noteRow.source, noteRow.kind, noteRow.path, noteRow.at, noteRow.created_by],
      ['note', 'note', '/industries/glass', `${today()} 19:00:00`, raw.prepare(`SELECT id FROM users WHERE username = 'andrew'`).get().id]);
    assert.equal((await call('POST', '/api/website/history/notes', { cookie: andrew, body: { title: ' ' } })).status, 400);
    assert.equal((await call('POST', '/api/website/history/notes', { cookie: andrew, body: { title: 'Soon', day: '2999-01-01' } })).status, 400);
    assert.equal((await call('POST', '/api/website/history/notes', { cookie: andrew, body: { title: 'Odd page', path: '/two words' } })).status, 400);
    assert.equal((await call('PUT', `/api/website/history/notes/${logged.data.id}`, { cookie: andrew, body: { title: 'New glass page' } })).status, 200);
    assert.deepEqual([raw.prepare('SELECT at, detail, path FROM site_changes WHERE id = ?').get(logged.data.id)].map((r) => [r.at, r.detail, r.path])[0],
      [`${today()} 19:00:00`, 'Glass buyers asked for the batch chemistry', '/industries/glass'], 'what an edit leaves out, the note keeps');
    const { addDays } = await import(path.join(workerDir, 'src/validate.js'));
    assert.equal((await call('POST', '/api/website/history/notes', { cookie: andrew, body: { title: 'From further east', day: addDays(today(), 1) } })).status, 201, 'tomorrow in California is today further east');
    assert.equal((await call('POST', '/api/website/history/notes', { cookie: andrew, body: { title: 'Too soon', day: addDays(today(), 2) } })).status, 400);
    const shanes = await call('POST', '/api/website/history/notes', { cookie: shane, body: { title: 'Home page hero video shortened' } });
    assert.equal((await call('PUT', `/api/website/history/notes/${shanes.data.id}`, { cookie: andrew, body: { title: 'Mine now' } })).status, 403);
    assert.equal((await call('PUT', `/api/website/history/notes/${logged.data.id}`, { cookie: shane, body: { title: 'New glass page, with the data sheet' } })).status, 200);
    assert.equal(raw.prepare('SELECT title FROM site_changes WHERE id = ?').get(logged.data.id).title, 'New glass page, with the data sheet');
    const pr12 = raw.prepare(`SELECT id FROM site_changes WHERE ref = 'pr:12'`).get().id;
    assert.equal((await call('PUT', `/api/website/history/notes/${pr12}`, { cookie: shane, body: { title: 'Rewritten' } })).status, 404, 'the repository’s history is not a note');

    // No GitHub: the site's past is in the history, and nothing asks for more.
    assert.equal((await call('PUT', '/api/website/history/repo-token', { cookie: shane, body: { token: `github_pat_${'A1b2C3d4'.repeat(6)}` } })).status, 404);

    // A sitemap that does not answer is a failed check, said as such.
    sitemapStatus = 503;
    const down = await call('POST', '/api/website/check', { cookie: shane });
    assert.deepEqual([down.status, down.data.message], [502, 'The website’s sitemap answered 503'.replace('’', "'")]);
    assert.equal(lastRun('website').ok, 0);
    assert.deepEqual(strangers, [], 'no other site was asked for anything');
  } finally {
    globalThis.fetch = realFetch;
    delete env.WEBSITE_URL;
    raw.prepare(`UPDATE job_runs SET finished_at = datetime('now', '-2 days') WHERE ok = 0`).run();
  }
}

// ---- Deleting anything (an admin), a copy of everything kept ---------------------
// James, 30 Sep 2026: samples, orders, shipments, invoices, quotes and other
// documents can be deleted whatever their status — by an admin. Each goes to
// deleted_records first, with what went with it; files held in the database
// are copied to R2; what pointed at it stays and lets go; numbers are never
// handed out again.
{
  const QUERY_CAP = 45;
  const logOf = (kind, id) => raw.prepare('SELECT * FROM deleted_records WHERE kind = ? AND record_id = ? ORDER BY id DESC LIMIT 1').get(kind, id);
  const one = (sql, ...p) => raw.prepare(sql).get(...p);
  const count = (sql, ...p) => raw.prepare(sql).get(...p).c;
  const del = (path, cookie, reason) => call('DELETE', path, { cookie, body: reason === undefined ? undefined : { reason } });

  // A shipped sample, with its COA, a follow-up, a discussion, a task and an inbox line.
  const shipped = one(`SELECT s.id, s.sample_no, s.status FROM samples s WHERE s.status IN ('shipped', 'closed')
                        AND EXISTS (SELECT 1 FROM sample_documents d WHERE d.sample_id = s.id) ORDER BY s.id LIMIT 1`);
  assert.ok(shipped, 'a shipped sample with a COA to delete');
  const coa = one('SELECT id, filename, data FROM sample_documents WHERE sample_id = ? LIMIT 1', shipped.id);
  const shaneId = one(`SELECT id FROM users WHERE username = 'shane'`).id;
  raw.prepare(`INSERT INTO sample_followups (sample_id, date, method, summary, created_by) VALUES (?, '2031-01-02', 'call', 'Liked it', ?)`).run(shipped.id, shaneId);
  raw.prepare(`INSERT INTO comments (entity_type, entity_id, author_id, body) VALUES ('sample', ?, ?, 'Ship it Tuesday')`).run(shipped.id, shaneId);
  const task = raw.prepare(`INSERT INTO tasks (title, assignee_id, entity_type, entity_id, created_by) VALUES ('Call them about the sample', ?, 'sample', ?, ?)`).run(shaneId, shipped.id, shaneId).lastInsertRowid;
  raw.prepare(`INSERT INTO inbox_items (user_id, kind, title, entity_type, entity_id) VALUES (?, 'mention', 'About the sample', 'sample', ?)`).run(shaneId, shipped.id);
  assert.equal((await del(`/api/samples/${shipped.id}`, shane)).status, 403, 'a manager cannot');
  assert.equal((await del(`/api/samples/${shipped.id}`, andrew)).status, 403, 'nor staff');
  const gone = await del(`/api/samples/${shipped.id}`, adminC, 'Entered twice');
  assert.equal(gone.status, 200, JSON.stringify(gone.data));
  assert.ok(gone.queries <= QUERY_CAP, `deleting a sample took ${gone.queries} queries`);
  assert.equal(gone.data.label, shipped.sample_no);
  assert.equal(count('SELECT COUNT(*) c FROM samples WHERE id = ?', shipped.id), 0);
  assert.equal(count('SELECT COUNT(*) c FROM sample_documents WHERE sample_id = ?', shipped.id), 0, 'its COAs went with it');
  assert.equal(count(`SELECT COUNT(*) c FROM comments WHERE entity_type = 'sample' AND entity_id = ?`, shipped.id), 0, 'and its discussion');
  assert.equal(count(`SELECT COUNT(*) c FROM inbox_items WHERE entity_type = 'sample' AND entity_id = ?`, shipped.id), 0);
  assert.deepEqual({ ...one('SELECT entity_type, entity_id FROM tasks WHERE id = ?', task) }, { entity_type: null, entity_id: null }, 'the task stays, let go');
  const sampleLog = logOf('sample', shipped.id);
  assert.deepEqual([sampleLog.label, sampleLog.status, sampleLog.reason, sampleLog.deleted_by], [shipped.sample_no, shipped.status, 'Entered twice', one(`SELECT id FROM users WHERE username = 'admin'`).id]);
  const sampleCopy = JSON.parse(sampleLog.snapshot);
  assert.equal(sampleCopy.samples.id, shipped.id);
  assert.equal(sampleCopy.sample_followups.at(-1).summary, 'Liked it');
  assert.equal(sampleCopy.comments[0].body, 'Ship it Tuesday');
  assert.equal(sampleCopy.tasks_unlinked[0].id, Number(task));
  const keptCoa = sampleCopy.sample_documents.find((d) => d.id === coa.id);
  assert.ok(!('data' in keptCoa), 'no bytes in the log');
  assert.deepEqual(objects.get(keptCoa.data_r2_key).bytes, Buffer.from(coa.data), 'the COA itself, in R2');
  // Its number is never given again.
  const nextSample = await call('POST', '/api/samples', { cookie: andrew, body: { customer_id: geo.id, mineral_id: bulk.id, quantity_lb: 10, purpose: 'After a deletion' } });
  assert.equal(nextSample.status, 201, JSON.stringify(nextSample.data));
  assert.notEqual(nextSample.data.sample_no, shipped.sample_no);
  assert.equal((await del(`/api/samples/${shipped.id}`, adminC)).status, 404, 'deleted already');

  // An order with an invoice and a shipment raised from it: both stay, and let go.
  const sold = one(`SELECT o.id, o.order_number, o.status FROM orders o WHERE EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id)
                     AND o.status != 'draft' ORDER BY o.id LIMIT 1`);
  assert.ok(sold, 'an order with an invoice');
  const itsInvoice = one('SELECT id FROM invoices WHERE order_id = ? LIMIT 1', sold.id).id;
  const itsShipment = raw.prepare(`INSERT INTO shipments (shipment_number, order_id, destination, status, scheduled_date) VALUES ('SHP-2031-9001', ?, 'Stockton', 'delivered', '2031-01-03')`).run(sold.id).lastInsertRowid;
  const lines = count('SELECT COUNT(*) c FROM order_items WHERE order_id = ?', sold.id);
  const refused = await del(`/api/orders/${sold.id}`, shane);
  assert.equal(refused.status, 409, 'a manager: only a draft or cancelled order with nothing raised from it');
  const orderGone = await del(`/api/orders/${sold.id}`, adminC);
  assert.equal(orderGone.status, 200, JSON.stringify(orderGone.data));
  assert.equal(count('SELECT COUNT(*) c FROM orders WHERE id = ?', sold.id), 0);
  assert.equal(count('SELECT COUNT(*) c FROM order_items WHERE order_id = ?', sold.id), 0);
  assert.deepEqual([one('SELECT order_id FROM invoices WHERE id = ?', itsInvoice).order_id, one('SELECT order_id FROM shipments WHERE id = ?', itsShipment).order_id], [null, null]);
  const orderCopy = JSON.parse(logOf('order', sold.id).snapshot);
  assert.equal(orderCopy.order_items.length, lines);
  assert.deepEqual(orderCopy.invoices_unlinked.map((r) => r.id), [itsInvoice]);
  const nextOrder = await call('POST', '/api/orders', { cookie: shane, body: { customer_id: geo.id, warehouse_id: plant.id, order_date: `${sold.order_number.slice(4, 8)}-06-01`, items: [{ mineral_id: bulk.id, quantity: 1, unit_price: 10 }] } });
  assert.equal(nextOrder.status, 201, JSON.stringify(nextOrder.data));
  assert.notEqual(nextOrder.data.order_number, sold.order_number, 'an order number is never reused');
  // A manager still deletes a draft order, and it is kept in the log too.
  const draftGone = await del(`/api/orders/${nextOrder.data.id}`, shane);
  assert.equal(draftGone.status, 200, JSON.stringify(draftGone.data));
  assert.ok(logOf('order', nextOrder.data.id));

  // A delivered shipment: an admin's; a manager, only scheduled or cancelled.
  assert.equal((await del(`/api/shipments/${itsShipment}`, shane)).status, 409);
  assert.equal((await del(`/api/shipments/${itsShipment}`, adminC)).status, 200);
  assert.equal(count('SELECT COUNT(*) c FROM shipments WHERE id = ?', itsShipment), 0);
  assert.equal(logOf('shipment', itsShipment).label, 'SHP-2031-9001');

  // An invoice with payments and an attached scan: all of it goes, the scan to
  // R2 first; its PDF stays in Documents, let go; its number is never reused.
  const paid = one(`SELECT i.id, i.invoice_number, i.issue_date FROM invoices i WHERE EXISTS (SELECT 1 FROM payments p WHERE p.invoice_id = i.id) ORDER BY i.id LIMIT 1`);
  assert.ok(paid, 'an invoice with a payment');
  const scan = Buffer.from('%PDF-1.4 a scanned remittance');
  const scanId = raw.prepare(`INSERT INTO attachments (parent_type, parent_id, filename, mime, size, data, uploaded_by) VALUES ('invoice', ?, 'remittance.pdf', 'application/pdf', ?, ?, ?)`).run(paid.id, scan.length, scan, shaneId).lastInsertRowid;
  const brandVersion = one('SELECT MAX(version) AS v FROM brand_config').v;
  const itsPdf = { id: raw.prepare(`INSERT INTO documents (doc_type, title, linked_type, linked_id, brand_version, status, created_by) VALUES ('invoice', 'Its PDF', 'invoice', ?, ?, 'issued', ?)`).run(paid.id, brandVersion, shaneId).lastInsertRowid };
  raw.prepare(`INSERT INTO comments (entity_type, entity_id, author_id, body) VALUES ('invoice', ?, ?, 'Paid by wire')`).run(paid.id, shaneId);
  const paymentCount = count('SELECT COUNT(*) c FROM payments WHERE invoice_id = ?', paid.id);
  const invoiceGone = await del(`/api/invoices/${paid.id}`, adminC, 'Test invoice');
  assert.equal(invoiceGone.status, 200, JSON.stringify(invoiceGone.data));
  assert.ok(invoiceGone.queries <= QUERY_CAP, `deleting an invoice took ${invoiceGone.queries} queries`);
  assert.equal(count('SELECT COUNT(*) c FROM invoices WHERE id = ?', paid.id), 0);
  assert.equal(count('SELECT COUNT(*) c FROM payments WHERE invoice_id = ?', paid.id), 0);
  assert.equal(count(`SELECT COUNT(*) c FROM attachments WHERE parent_type = 'invoice' AND parent_id = ?`, paid.id), 0);
  const invoiceCopy = JSON.parse(logOf('invoice', paid.id).snapshot);
  assert.equal(invoiceCopy.payments.length, paymentCount);
  assert.deepEqual(objects.get(invoiceCopy.attachments.find((a) => a.id === Number(scanId)).data_r2_key).bytes, scan);
  assert.equal(invoiceCopy.comments[0].body, 'Paid by wire');
  assert.deepEqual({ ...one('SELECT status, void_reason, linked_type, linked_id FROM documents WHERE id = ?', itsPdf.id) },
    { status: 'void', void_reason: `Invoice ${paid.invoice_number} deleted`, linked_type: 'invoice', linked_id: paid.id },
    'its PDF goes void, as with a voided invoice, and keeps its place');
  const { nextInvoiceNumber } = await import(path.join(workerDir, 'src/services.js'));
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const nextInvoice = await runWithEnv(env, () => nextInvoiceNumber(paid.issue_date));
  assert.notEqual(nextInvoice, paid.invoice_number, 'an invoice number is never reused');

  // A quote raised into an invoice, and a file on an Assets shelf.
  const quote = one(`SELECT d.id, d.doc_number FROM documents d WHERE d.doc_type = 'quote' AND EXISTS (SELECT 1 FROM invoices i WHERE i.quote_document_id = d.id) ORDER BY d.id LIMIT 1`);
  assert.ok(quote, 'a quote raised into an invoice');
  const raised = one('SELECT id FROM invoices WHERE quote_document_id = ?', quote.id).id;
  assert.equal((await del(`/api/documents/${quote.id}`, shane)).status, 403);
  const quoteGone = await del(`/api/documents/${quote.id}`, adminC);
  assert.equal(quoteGone.status, 200, JSON.stringify(quoteGone.data));
  assert.ok(quoteGone.queries <= QUERY_CAP, `deleting a document took ${quoteGone.queries} queries`);
  assert.equal(quoteGone.data.label, quote.doc_number);
  assert.equal(count('SELECT COUNT(*) c FROM documents WHERE id = ?', quote.id), 0);
  assert.equal(count('SELECT COUNT(*) c FROM quote_outcomes WHERE document_id = ?', quote.id), 0);
  assert.equal(one('SELECT quote_document_id FROM invoices WHERE id = ?', raised).quote_document_id, null, 'the invoice stays, let go');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4520000000049454e44ae426082', 'hex');
  const added = await call('POST', '/api/locker/files', { cookie: andrew, body: { title: 'Logo to delete', shelf: 'Brand', file_base64: png.toString('base64'), file_format: 'png', filename: 'logo.png' } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const shelved = one('SELECT id, document_id FROM asset_files WHERE title = ?', 'Logo to delete');
  const fileKeys = raw.prepare('SELECT r2_key FROM document_files WHERE document_id = ?').all(shelved.document_id).map((r) => r.r2_key);
  const fileGone = await del(`/api/documents/${shelved.document_id}`, adminC);
  assert.equal(fileGone.status, 200, JSON.stringify(fileGone.data));
  assert.equal(count('SELECT COUNT(*) c FROM asset_files WHERE id = ?', shelved.id), 0, 'off its shelf');
  const fileCopy = JSON.parse(logOf('document', shelved.document_id).snapshot);
  assert.deepEqual(fileCopy.document_files.map((f) => f.r2_key), fileKeys, 'the log says where its files are');
  for (const k of fileKeys) assert.ok(objects.has(k), 'and they are still there');

  // A number is never handed out again, even where no counter had been kept
  // for its year: the deletion holds the counter past it.
  raw.prepare(`INSERT INTO orders (order_number, customer_id, warehouse_id, status, order_date) VALUES ('ORD-2034-0005', ?, ?, 'confirmed', '2034-02-01')`).run(geo.id, plant.id);
  raw.prepare(`INSERT INTO shipments (shipment_number, destination, status, scheduled_date) VALUES ('SHP-2034-0003', 'Houston', 'in_transit', '2034-02-02')`).run();
  assert.equal(count(`SELECT COUNT(*) c FROM doc_sequences WHERE doc_type IN ('order', 'shipment') AND year = 2034`), 0);
  assert.equal((await del(`/api/orders/${one(`SELECT id FROM orders WHERE order_number = 'ORD-2034-0005'`).id}`, adminC)).status, 200);
  assert.equal((await del(`/api/shipments/${one(`SELECT id FROM shipments WHERE shipment_number = 'SHP-2034-0003'`).id}`, adminC)).status, 200);
  const { nextOrderNumber, nextShipmentNumber } = await import(path.join(workerDir, 'src/services.js'));
  assert.equal(await runWithEnv(env, () => nextOrderNumber('2034-03-01')), 'ORD-2034-0006');
  assert.equal(await runWithEnv(env, () => nextShipmentNumber('2034-03-01')), 'SHP-2034-0004');
  const lastSample = one(`SELECT id, sample_no, site_code FROM samples ORDER BY id DESC LIMIT 1`);
  raw.prepare(`DELETE FROM doc_sequences WHERE doc_type = ?`).run(`sample:${lastSample.site_code}`);
  assert.equal((await del(`/api/samples/${lastSample.id}`, adminC, { not: 'a string' })).status, 200);
  assert.equal(logOf('sample', lastSample.id).reason, null, 'a reason that is not text is not kept');
  const { nextSampleNumber } = await import(path.join(workerDir, 'src/services.js'));
  assert.notEqual(await runWithEnv(env, () => nextSampleNumber(lastSample.site_code)), lastSample.sample_no, 'nor a sample’s');

  // The list, for an admin only, and one entry with its copy.
  assert.equal((await call('GET', '/api/deleted', { cookie: shane })).status, 403);
  const list = await call('GET', '/api/deleted', { cookie: adminC });
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.map((d) => d.id), [...list.data.map((d) => d.id)].sort((a, b) => b - a), 'newest first');
  assert.equal(list.data[0].kind, 'sample');
  assert.ok(list.data.every((d) => !('snapshot' in d)), 'the list, without the copies');
  assert.ok(list.data.find((d) => d.kind === 'sample' && d.reason === 'Entered twice' && d.deleted_by_name));
  const oneEntry = await call('GET', `/api/deleted/${list.data.find((d) => d.reason === 'Entered twice').id}`, { cookie: adminC });
  assert.equal(oneEntry.status, 200);
  assert.equal(oneEntry.data.snapshot.samples.sample_no, shipped.sample_no);
  assert.equal((await call('GET', `/api/deleted/${list.data[0].id}`, { cookie: shane })).status, 403);
}

// ---- Budgets: one fixed amount a category, every month (James, 30 Sep 2026) ----
// Migration 0008 starts each site and category from its figure now (the
// latest month up to this one, else the earliest ahead; "Needs a number"
// there is no budget), once; the budget is then the same in every month
// until a manager changes it, and every change is kept.
{
  const m8 = fs.readFileSync(path.join(workerDir, 'migrations/0008_fixed_budgets.sql'), 'utf8');
  const { today, addDays } = await import(path.join(workerDir, 'src/validate.js'));
  const thisMonth = today().slice(0, 7);
  const monthAt = (n) => addDays(`${thisMonth}-15`, n * 31).slice(0, 7);
  const SITE = 'TX-BGT-01';
  raw.prepare(`INSERT INTO mine_sites (name, code, status) VALUES ('Budget test', ?, 'active')`).run(SITE);
  const monthly = raw.prepare('INSERT INTO budgets (site_code, category, month, amount, source_status) VALUES (?, ?, ?, ?, ?)');
  monthly.run(SITE, 'Marketing', monthAt(-2), 900, 'confirmed');
  monthly.run(SITE, 'Marketing', monthAt(-1), 1200, 'estimate');
  monthly.run(SITE, 'Marketing', monthAt(2), 5000, 'confirmed');
  monthly.run(SITE, 'Equipment', monthAt(3), 8000, 'confirmed');
  monthly.run(SITE, 'Equipment', monthAt(2), 7000, 'confirmed');
  monthly.run(SITE, 'Travel & Entertainment', monthAt(-3), 400, 'confirmed');
  monthly.run(SITE, 'Travel & Entertainment', monthAt(-1), 0, 'needs_number');
  monthly.run(SITE, 'Other Operating', monthAt(0), 0, 'confirmed');
  raw.exec(m8);
  raw.exec(m8);
  const fixedNow = () => Object.fromEntries(raw.prepare('SELECT category, amount FROM fixed_budgets WHERE site_code = ?').all(SITE).map((r) => [r.category, r.amount]));
  assert.deepEqual(fixedNow(), { Marketing: 1200, Equipment: 7000, 'Other Operating': 0 },
    'the latest figure up to now; else the earliest ahead; "Needs a number" there is no budget (an older figure is not brought back); a real zero is one');
  const changesOf = () => raw.prepare('SELECT category, amount, source, changed_by FROM budget_changes WHERE site_code = ? ORDER BY id').all(SITE).map((r) => ({ ...r }));
  assert.equal(changesOf().length, 3, 'each history begun once, run twice');
  assert.ok(changesOf().every((c) => c.source === 'monthly budgets'));
  assert.equal(raw.prepare('SELECT COUNT(*) c FROM budgets WHERE site_code = ?').get(SITE).c, 8, 'the monthly rows are kept');
  assert.ok(raw.prepare(`SELECT COUNT(*) c FROM fixed_budgets WHERE site_code = 'CA-STK-01'`).get().c > 0, 'a seeded database has its fixed budgets too');

  // The same budget in every month.
  for (const n of [-6, 0, 9]) {
    const page = await call('GET', `/api/budgets?site=${SITE}&month=${monthAt(n)}`, { cookie: andrew });
    assert.equal(page.status, 200);
    const mk = page.data.categories.find((c) => c.category === 'Marketing');
    assert.deepEqual([mk.budget, mk.enforced], [1200, true], `in ${monthAt(n)}`);
    assert.equal(page.data.categories.find((c) => c.category === 'Travel & Entertainment').budget, null);
    assert.ok(!('needsNumbers' in page.data));
  }
  const plan = await call('GET', `/api/plan/${SITE}/actual?months=3`, { cookie: shane });
  assert.equal(plan.status, 200, JSON.stringify(plan.data));
  assert.deepEqual(plan.data.months.map((m) => m.categories.find((c) => c.category === 'Equipment').budget), [7000, 7000, 7000], 'plan vs actual, month by month');

  // A manager sets one; the same amount again writes nothing; empty takes it off.
  const setIt = (cookie, body) => call('PUT', '/api/budgets', { cookie, body: { site_code: SITE, ...body } });
  assert.equal((await setIt(andrew, { category: 'Marketing', amount: 1500 })).status, 403, 'a manager’s');
  assert.equal((await setIt(shane, { category: 'Marketing', amount: -5 })).status, 400);
  assert.equal((await setIt(shane, { category: 'Snacks', amount: 5 })).status, 400);
  assert.equal((await call('PUT', '/api/budgets', { cookie: shane, body: { site_code: 'XX-NOPE-01', category: 'Marketing', amount: 5 } })).status, 400);
  const set = await setIt(shane, { category: 'Marketing', amount: 1500 });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  assert.deepEqual([set.data.budget, set.data.enforced, set.data.updated_by_name], [1500, true, raw.prepare(`SELECT full_name FROM users WHERE username = 'shane'`).get().full_name]);
  assert.equal((await setIt(shane, { category: 'Marketing', amount: 1500 })).status, 200);
  assert.equal(changesOf().length, 4, 'an unchanged amount writes nothing');
  // Spend over a budget needs an admin's approval; with no budget, nothing is over.
  const { effectiveRequirement } = await import(path.join(workerDir, 'src/services.js'));
  const reqFor = (category, amount) => runWithEnv(env, () => effectiveRequirement({ site_code: SITE, category, amount, date: `${thisMonth}-10`, vendor: 'Budget test', status: 'pending', is_capital: 0 }));
  assert.equal((await reqFor('Marketing', 1400)).overBudget, false);
  const over = await reqFor('Marketing', 1600);
  assert.deepEqual([over.overBudget, over.minAdmin >= 1], [true, true], 'over the fixed amount');
  assert.equal((await reqFor('Travel & Entertainment', 90000)).overBudget, false, 'no budget, nothing to be over');
  assert.equal((await setIt(shane, { category: 'Equipment', amount: null })).status, 200);
  assert.deepEqual(fixedNow(), { Marketing: 1500, 'Other Operating': 0 });
  assert.deepEqual(changesOf().slice(-2).map((c) => [c.category, c.amount, c.source]), [['Marketing', 1500, 'app'], ['Equipment', null, 'app']]);
  const history = await call('GET', `/api/budgets/history?site=${SITE}`, { cookie: andrew });
  assert.equal(history.status, 200);
  assert.deepEqual(history.data.map((h) => [h.category, h.amount]).slice(0, 2), [['Equipment', null], ['Marketing', 1500]], 'newest first');
  assert.ok(history.data[0].changed_by_name);

  // A new site starts with no budgets, and no monthly placeholders.
  const born = await call('POST', '/api/sites/bootstrap', { cookie: adminC, body: { name: 'Budgetless', code: 'TX-NEW-01' } });
  assert.equal(born.status, 201, JSON.stringify(born.data));
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM fixed_budgets WHERE site_code = 'TX-NEW-01'`).get().c, 0);
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM budgets WHERE site_code = 'TX-NEW-01'`).get().c, 0);
}

// ---- Import from Excel or CSV (James, 30 Sep 2026) ---------------------------
// The browser reads the file and sends rows the forms would send; each row
// comes back added, already here (left alone) or with the reason it was not
// taken. Nothing already here is changed, a batch lands whole, and even a
// full batch of 50 stays inside the query budget.
{
  const SITE = 'TX-BGT-01';
  const imp = (kind, cookie, body) => call('POST', `/api/import/${kind}`, { cookie, body });
  const statuses = (r) => r.data.results.map((x) => x.status);

  // Budgets: a manager's, like Set budgets.
  assert.equal((await imp('budgets', andrew, { rows: [{ site_code: SITE, category: 'Marketing', amount: 1 }] })).status, 403);
  assert.equal((await imp('budgets', shane, { rows: [] })).status, 400);
  assert.equal((await imp('budgets', shane, { rows: Array(51).fill({ site_code: SITE, category: 'Marketing', amount: 1 }) })).status, 400);
  const changesBefore = raw.prepare('SELECT COUNT(*) c FROM budget_changes WHERE site_code = ?').get(SITE).c;
  const bud = await imp('budgets', shane, { rows: [
    { site_code: SITE, category: 'Marketing', amount: 1500 },
    { site_code: SITE, category: 'Travel & Entertainment', amount: 300.456 },
    { site_code: SITE, category: 'Travel & Entertainment', amount: 999 },
    { site_code: SITE, category: 'Snacks', amount: 5 },
    { site_code: 'XX-NOPE-01', category: 'Marketing', amount: 5 },
    { site_code: SITE, category: 'Equipment', amount: -1 },
    { site_code: SITE, category: 'Other Operating', amount: 25 },
  ] });
  assert.equal(bud.status, 200, JSON.stringify(bud.data));
  assert.deepEqual(statuses(bud), ['same', 'added', 'error', 'error', 'error', 'error', 'changed'], 'a new budget is added; a different amount is a change');
  assert.match(bud.data.results[2].message, /twice/);
  assert.equal(bud.data.results[6].message, 'Was $0.00 a month');
  assert.equal(bud.data.results[1].message, 'New budget');
  const fixedOf = (cat) => raw.prepare('SELECT amount, updated_by FROM fixed_budgets WHERE site_code = ? AND category = ?').get(SITE, cat);
  assert.equal(fixedOf('Travel & Entertainment').amount, 300.46, 'to the cent');
  assert.equal(fixedOf('Other Operating').amount, 25);
  assert.ok(fixedOf('Other Operating').updated_by, 'who imported it');
  assert.deepEqual(raw.prepare('SELECT category, amount, source FROM budget_changes WHERE site_code = ? ORDER BY id').all(SITE).slice(changesBefore).map((r) => [r.category, r.amount, r.source]),
    [['Travel & Entertainment', 300.46, 'import'], ['Other Operating', 25, 'import']], 'each change kept, as an import');
  const bigBudget = await imp('budgets', shane, { rows: Array.from({ length: 50 }, (_, i) => ({ site_code: SITE, category: ['Marketing', 'Equipment'][i % 2], amount: 10 + i })) });
  assert.equal(bigBudget.status, 200);
  assert.ok(bigBudget.queries <= 45, `50 budget rows took ${bigBudget.queries} queries`);
  assert.deepEqual(statuses(bigBudget).slice(0, 3), ['changed', 'added', 'error']);
  assert.equal(fixedOf('Marketing').amount, 10);

  // Spend: logged as Log spend logs it, numbered from the counter; anyone who can log spend.
  const expCount = () => raw.prepare('SELECT COUNT(*) c FROM expenses').get().c;
  const before = expCount();
  // Last year's dates: always in the past, and always "logged late", whatever today is.
  const year = String(Number(today().slice(0, 4)) - 1);
  const spendRow = (n, extra = {}) => ({ date: `${year}-01-${String((n % 28) + 1).padStart(2, '0')}`, vendor: `Import vendor ${n}`, category: 'Processing Supplies', amount: 10 + n, purpose: `Bags ${n}`, site_code: SITE, ...extra });
  const spend = await imp('expenses', andrew, { file: 'spend.xlsx', rows: [
    spendRow(1, { category: 'Equipment', is_capital: true, receipt_ref: 'R-1' }),
    spendRow(2, { is_capital: true }),
    spendRow(1, { category: 'Equipment', is_capital: true, receipt_ref: 'R-1' }),
    spendRow(3, { date: `${year}-02-30` }),
    spendRow(4, { amount: 0 }),
    spendRow(5, { purpose: '  ' }),
    spendRow(6, { site_code: 'XX-NOPE-01' }),
    spendRow(7, { category: 'Snacks' }),
    spendRow(8, { vendor: '' }),
    spendRow(9, { site_code: undefined }),
    spendRow(10, { date: '1899-12-31' }),
    spendRow(1, { category: 'Equipment', is_capital: true, purpose: 'Bags 1, a second lot' }),
  ] });
  assert.equal(spend.status, 200, JSON.stringify(spend.data));
  assert.deepEqual(statuses(spend), ['added', 'added', 'same', 'error', 'error', 'error', 'error', 'error', 'error', 'added', 'error', 'added'],
    'the same purchase twice is one; a time with no date is not a date; a different purpose is another purchase');
  assert.equal(expCount(), before + 4);
  const [n1, n2, n9] = [0, 1, 9].map((i) => spend.data.results[i].message);
  assert.match(n1, new RegExp(`^EXP-${year}-\\d{4}$`));
  assert.deepEqual([Number(n2.slice(-4)) - Number(n1.slice(-4)), Number(n9.slice(-4)) - Number(n1.slice(-4))], [1, 2], 'numbered in the order of the file');
  const logged = raw.prepare('SELECT * FROM expenses WHERE expense_number = ?').get(n1);
  assert.deepEqual([logged.status, logged.is_capital, logged.receipt_ref, logged.site_code, logged.late_submission, logged.submitted_by],
    ['approved', 1, 'R-1', SITE, 1, raw.prepare(`SELECT id FROM users WHERE username = 'andrew'`).get().id], 'on the books, logged late by the same rule');
  assert.equal(raw.prepare('SELECT is_capital FROM expenses WHERE expense_number = ?').get(n2).is_capital, 0, 'only equipment is bought outright');
  assert.equal(raw.prepare('SELECT site_code FROM expenses WHERE expense_number = ?').get(n9).site_code, 'CA-STK-01', 'no site: the main one');
  const again = await imp('expenses', andrew, { rows: [spendRow(1, { category: 'Equipment', vendor: 'IMPORT VENDOR 1 ' }), spendRow(2)] });
  assert.deepEqual(statuses(again), ['same', 'same'], 'importing the file again adds nothing');
  assert.equal(again.data.results[0].message, `Logged as ${n1}`, 'and says which entry it is');
  const next = await call('POST', '/api/expenses', { cookie: andrew, body: { date: `${year}-01-05`, vendor: 'After import', category: 'Marketing', amount: 5, purpose: 'x', site_code: SITE } });
  assert.equal(Number(next.data.expense_number.slice(-4)), Number(n9.slice(-4)) + 2, 'the next one carries on from the block');
  assert.equal((await imp('expenses', andrew, { rows: ['2021', '2022', '2023', '2024'].map((y, n) => spendRow(n, { date: `${y}-03-03` })) })).status, 400, 'three years a batch at most');
  const full = await imp('expenses', andrew, { rows: Array.from({ length: 50 }, (_, n) => spendRow(100 + n, { date: n % 2 ? `${year}-03-0${(n % 9) + 1}` : `${Number(year) - 1}-12-1${n % 9}` })) });
  assert.equal(full.status, 200, JSON.stringify(full.data));
  assert.ok(statuses(full).every((x) => x === 'added'));
  assert.ok(full.queries <= 45, `50 spend rows took ${full.queries} queries`);
  assert.equal(new Set(full.data.results.map((r) => r.message)).size, 50, 'fifty numbers, all different');
  assert.ok(full.data.results.some((r) => r.message.startsWith(`EXP-${Number(year) - 1}-`)), 'last year’s spend, numbered in last year');
  // One email for the imported lines at or over the review figure, not one a line.
  const figure = (await call('GET', '/api/notify/settings', { cookie: shane })).data.spend_review_amount;
  const bigOnes = await imp('expenses', andrew, { file: 'Big spend.xlsx', rows: [spendRow(300, { amount: figure + 1 }), spendRow(301, { amount: figure + 2 }), spendRow(302, { amount: 1 })] });
  const bigNumbers = bigOnes.data.results.map((r) => r.message);
  const spendMails = () => raw.prepare(`SELECT subject, body FROM notifications WHERE event = 'spend.over' ORDER BY id`).all();
  const mailsBefore = spendMails().length;
  const done = await imp('expenses/done', andrew, { numbers: [...bigNumbers, n1], file: 'Big spend.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.raised, 2);
  assert.ok(done.queries <= 10, `the summary took ${done.queries} queries`);
  const mail = spendMails().slice(mailsBefore);
  assert.equal(mail.length, 1, 'one email');
  assert.match(mail[0].subject, /^Spend to review: 2 imported lines at or over \$/);
  assert.ok(mail[0].body.includes(bigNumbers[0]) && mail[0].body.includes(bigNumbers[1]) && !mail[0].body.includes(bigNumbers[2]));
  assert.equal((await imp('expenses/done', shane, { numbers: bigNumbers })).data.raised, 0, 'only the importer’s own lines');
  assert.equal((await imp('expenses/done', andrew, { numbers: bigNumbers })).data.raised, 0, 'asked again: nothing sent twice');
  assert.equal(spendMails().length, mailsBefore + 1);

  // Leads & customers: added as Add a company adds them; one already here is left alone.
  const existingName = raw.prepare('SELECT name FROM customers ORDER BY id LIMIT 1').get().name;
  const shaneId = raw.prepare(`SELECT id FROM users WHERE username = 'shane'`).get().id;
  const people = await imp('customers', andrew, { file: 'Leads 2026.xlsx', rows: [
    { name: 'Import Test Aqua Farms', contact_name: 'Rita Moss', email: 'rita@aqua.example', phone: '555-0100', website: 'aqua.example', country: 'Tampa, FL',
      address: '1 Dock St\nTampa, FL', segment: 'Aquaculture', source: 'trade_show', owner_id: shaneId, stage: 'customer', ask: 'Tote pricing', notes: 'Met at the show' },
    { name: `  ${existingName.toUpperCase()}  ` },
    { name: 'Import Test Bad Email', email: 'not-an-email' },
    { name: '' },
    { name: 'Import Test Plain', source: 'billboard', owner_id: 999999, stage: 'frozen' },
    { name: 'import test plain' },
  ] });
  assert.equal(people.status, 200, JSON.stringify(people.data));
  assert.deepEqual(statuses(people), ['added', 'same', 'error', 'error', 'added', 'same']);
  const aqua = raw.prepare(`SELECT c.*, l.source, l.segment, l.owner_id, l.ask, l.website FROM customers c JOIN lead_details l ON l.customer_id = c.id WHERE c.name = 'Import Test Aqua Farms'`).get();
  assert.deepEqual([aqua.contact_name, aqua.email, aqua.address, aqua.country, aqua.pipeline_stage, aqua.source, aqua.segment, aqua.owner_id, aqua.ask, aqua.website],
    ['Rita Moss', 'rita@aqua.example', '1 Dock St\nTampa, FL', 'Tampa, FL', 'customer', 'trade_show', 'Aquaculture', shaneId, 'Tote pricing', 'aqua.example']);
  const plain = raw.prepare(`SELECT c.pipeline_stage, l.source, l.owner_id FROM customers c JOIN lead_details l ON l.customer_id = c.id WHERE c.name = 'Import Test Plain'`).get();
  assert.deepEqual({ ...plain }, { pipeline_stage: null, source: 'other', owner_id: null }, 'an unknown source is Other; no such person, no owner');
  assert.equal(raw.prepare(`SELECT summary FROM customer_activities WHERE customer_id = ? AND kind = 'system'`).get(aqua.id).summary, 'Imported from Leads 2026.xlsx');
  const view = await call('GET', `/api/customers/${aqua.id}`, { cookie: andrew });
  assert.equal(view.status, 200);
  assert.equal(view.data.owner_name, raw.prepare('SELECT full_name FROM users WHERE id = ?').get(shaneId).full_name);
  const many = await imp('customers', andrew, { rows: Array.from({ length: 50 }, (_, n) => ({ name: `Import Batch Co ${n}`, email: `co${n}@example.com`, source: 'outreach' })) });
  assert.equal(many.status, 200);
  assert.ok(statuses(many).every((x) => x === 'added'));
  assert.ok(many.queries <= 45, `50 companies took ${many.queries} queries`);
  assert.equal(raw.prepare(`SELECT COUNT(*) c FROM lead_details l JOIN customers c ON c.id = l.customer_id WHERE c.name LIKE 'Import Batch Co %'`).get().c, 50);
  assert.equal((await imp('customers', null, { rows: [{ name: 'Nobody' }] })).status, 401);
}

// ---- Review items James approved (30 Sep 2026) --------------------------------
// Marketing's business results; a sample's delivery and feedback dates; and the
// reminders of an unanswered website enquiry and of late sample feedback.
{
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const { reminders, enquiryStage, workingHours, workingStart, businessDaysWaited } = await import(path.join(workerDir, 'src/reminders.js'));
  const { businessDaysAfter, businessClock } = await import(path.join(workerDir, 'src/validate.js'));
  const uidOf = (u) => raw.prepare('SELECT id FROM users WHERE username = ?').get(u).id;
  const at = (iso) => Date.parse(iso);

  // What marketing brought in, by California month, with the month before.
  const custId = raw.prepare('SELECT id FROM customers ORDER BY id LIMIT 1').get().id;
  const mineralId = raw.prepare('SELECT id FROM minerals ORDER BY id LIMIT 1').get().id;
  const brand = raw.prepare('SELECT MAX(version) AS v FROM brand_config').get().v;
  const act = raw.prepare(`INSERT INTO customer_activities (customer_id, kind, summary, happened_at, created_at) VALUES (?, 'form', 'Website form', ?, ?)`);
  act.run(custId, '2019-03-10', '2019-03-10 18:00:00');
  act.run(custId, '2019-03-31', '2019-04-01 05:00:00');
  act.run(custId, '2019-02-11', '2019-02-11 18:00:00');
  const smp = raw.prepare(`INSERT INTO samples (sample_no, customer_id, mineral_id, quantity_lb, status, created_at) VALUES (?, ?, ?, 5, 'closed', ?)`);
  smp.run('SMP-TEST-1903A', custId, mineralId, '2019-03-05 12:00:00');
  smp.run('SMP-TEST-1903B', custId, mineralId, '2019-04-01 06:30:00'); // 31 Mar in California
  smp.run('SMP-TEST-1904', custId, mineralId, '2019-04-01 09:00:00');
  const quote = raw.prepare(`INSERT INTO documents (doc_type, title, brand_version, status, created_by, issued_at, amount) VALUES ('quote', ?, ?, ?, ?, ?, ?)`);
  const q1 = quote.run('Test quote A', brand, 'issued', uidOf('shane'), '2019-03-07 12:00:00', 1000).lastInsertRowid;
  quote.run('Test quote B', brand, 'issued', uidOf('shane'), '2019-03-08 12:00:00', 500);
  quote.run('Test quote void', brand, 'void', uidOf('shane'), '2019-03-08 12:00:00', 9999);
  raw.prepare(`INSERT INTO quote_outcomes (document_id, outcome, decided_at, created_at) VALUES (?, 'accepted', '2019-03-20', '2019-03-20 18:00:00')`).run(q1);
  const res = await call('GET', '/api/marketing/results?month=2019-03', { cookie: andrew });
  assert.equal(res.status, 200);
  assert.deepEqual(
    [res.data.month, res.data.before, res.data.enquiries, res.data.enquiries_before, res.data.samples, res.data.quotes, res.data.quoted, res.data.wins, res.data.won],
    ['2019-03', '2019-02', 2, 1, 2, 2, 1500, 1, 1000], 'counted on California’s calendar; a void quote is not'
  );
  assert.ok(res.queries <= 5);
  const current = (await call('GET', '/api/marketing/results?month=nonsense', { cookie: andrew })).data;
  assert.deepEqual([current.month, current.through], [today().slice(0, 7), Number(today().slice(8, 10))], 'this month so far, against the same days of the one before');
  assert.ok(current.before_through <= current.through);

  // California's clock and business days.
  assert.deepEqual(businessClock(at('2026-10-02T22:00:00Z')), { date: '2026-10-02', weekday: 5, hour: 15 });
  assert.equal(new Date(businessDaysAfter(at('2026-10-02T22:00:00Z'), 1)).toISOString(), '2026-10-05T22:00:00.000Z', 'Friday afternoon, then Monday afternoon');
  assert.equal(new Date(businessDaysAfter(at('2026-10-03T17:00:00Z'), 1)).toISOString(), '2026-10-05T17:00:00.000Z', 'Saturday, then Monday');
  assert.equal(new Date(businessDaysAfter(at('2026-10-01T17:00:00Z'), 2)).toISOString(), '2026-10-05T17:00:00.000Z', 'Thursday, two business days on: Monday');
  assert.deepEqual([at('2026-10-05T15:00:00Z'), at('2026-10-05T14:59:00Z'), at('2026-10-03T18:00:00Z'), at('2026-10-06T01:00:00Z')].map((t) => workingHours(t)),
    [true, false, false, false], '8am to 6pm, Monday to Friday, in California');
  const row = { created_at: '2026-10-02 22:00:00', owner_id: 1, sent: null };
  assert.deepEqual([at('2026-10-05T21:59:00Z'), at('2026-10-05T22:00:00Z'), at('2026-10-06T22:00:00Z')].map((t) => enquiryStage(row, t)), [null, 'owner', 'managers']);
  assert.equal(enquiryStage({ ...row, sent: 'owner' }, at('2026-10-05T23:00:00Z')), null, 'once');
  assert.equal(enquiryStage({ ...row, owner_id: null }, at('2026-10-05T22:00:00Z')), 'managers', 'nobody owns it: the managers');

  // The clock starts at the next working hour; a weekend or evening enquiry is not chased early.
  const iso = (t) => new Date(t).toISOString();
  assert.equal(iso(workingStart(at('2026-10-10T16:00:00Z'))), '2026-10-12T15:00:00.000Z', 'Saturday 9am: from Monday 8am');
  assert.equal(iso(workingStart(at('2026-10-03T01:00:00Z'))), '2026-10-05T15:00:00.000Z', 'Friday 6pm: from Monday 8am');
  assert.equal(iso(workingStart(at('2026-10-05T14:00:00Z'))), '2026-10-05T15:00:00.000Z', 'Monday 7am: from 8am');
  assert.equal(iso(workingStart(at('2026-10-05T17:00:00Z'))), '2026-10-05T17:00:00.000Z', 'in working hours: as it came');
  assert.deepEqual([at('2026-10-13T14:59:00Z'), at('2026-10-13T15:00:00Z')].map((t) => enquiryStage({ created_at: '2026-10-10 16:00:00', owner_id: 1 }, t)),
    [null, 'owner'], 'a Saturday enquiry: its owner hears on Tuesday at 8am, not Monday');
  assert.equal(businessDaysWaited('2026-10-07 17:00:00', at('2026-10-14T17:00:00Z')), 5);

  // Unanswered enquiries, on one fixed clock: only these, not the ones earlier tests left.
  raw.exec(`INSERT INTO reminders_sent (kind, ref_id, stage) SELECT 'enquiry', id, 'managers' FROM customer_activities WHERE kind = 'form' ON CONFLICT DO NOTHING`);
  raw.exec(`INSERT INTO reminders_sent (kind, ref_id, stage) SELECT 'sample_feedback', id, IFNULL(feedback_due_at, '') FROM samples WHERE true ON CONFLICT DO NOTHING`);
  const CAME = '2026-10-07 17:00:00'; // Wednesday, 10am in California
  const form = raw.prepare(`INSERT INTO customer_activities (customer_id, kind, summary, happened_at, created_at) VALUES (?, 'form', 'Website form', ?, ?)`);
  const company = (name, owner, came = CAME) => {
    const id = raw.prepare(`INSERT INTO customers (name, pipeline_stage) VALUES (?, 'prospect')`).run(name).lastInsertRowid;
    raw.prepare('INSERT INTO lead_details (customer_id, source, owner_id) VALUES (?, ?, ?)').run(id, 'website', owner);
    return { id: Number(id), form: Number(form.run(id, came.slice(0, 10), came).lastInsertRowid) };
  };
  const waiting = company('Reminder Test Unanswered', uidOf('andrew'));
  const answered = company('Reminder Test Answered', uidOf('andrew'));
  raw.prepare(`INSERT INTO customer_activities (customer_id, kind, summary, happened_at, created_by, created_at) VALUES (?, 'call', 'Called back', '2026-10-07', ?, '2026-10-07 18:00:00')`).run(answered.id, uidOf('andrew'));
  const orphan = company('Reminder Test Unowned', null);
  const closed = company('Reminder Test Closed', uidOf('andrew'));
  raw.prepare(`UPDATE lead_details SET closed_reason = 'price' WHERE customer_id = ?`).run(closed.id);
  const twice = company('Reminder Test Twice', uidOf('andrew'));
  const secondForm = Number(form.run(twice.id, '2026-10-08', '2026-10-08 16:00:00').lastInsertRowid);
  const inbox = (customerId) => raw.prepare(`SELECT user_id, title FROM inbox_items WHERE entity_type = 'customer' AND entity_id = ? ORDER BY id`).all(customerId).map((r) => [r.user_id, r.title]);
  const remindedFor = (formId) => raw.prepare(`SELECT stage FROM reminders_sent WHERE kind = 'enquiry' AND ref_id = ? ORDER BY stage`).all(formId).map((r) => r.stage);
  const run = (iso) => runWithEnv(env, () => reminders(at(iso)));
  assert.equal(await run('2026-10-10T18:00:00Z'), 'outside working hours', 'Saturday');
  assert.equal(await run('2026-10-07T21:00:00Z'), 'nothing due', 'the same afternoon: not yet a business day');
  queries = 0;
  assert.equal(await run('2026-10-08T17:00:00Z'), '3 reminders sent', 'Thursday 10am: one business day');
  assert.ok(queries <= 20, `the reminders took ${queries} queries`);
  assert.deepEqual(inbox(waiting.id), [[uidOf('andrew'), 'Enquiry not answered: Reminder Test Unanswered']], 'the owner, after a business day');
  const managerIds = raw.prepare(`SELECT id FROM users WHERE active = 1 AND role IN ('manager', 'admin') ORDER BY id`).all().map((u) => u.id);
  assert.deepEqual(inbox(orphan.id).map(([u]) => u).sort((a, b) => a - b), managerIds, 'no owner: the managers at the first reminder');
  assert.deepEqual([inbox(answered.id), inbox(closed.id)], [[], []], 'a call logged, or not a fit: no reminder');
  assert.deepEqual([remindedFor(twice.form), remindedFor(secondForm)], [['owner'], []], 'writing again does not restart the clock');
  assert.equal(await run('2026-10-08T18:00:00Z'), 'nothing due', 'once');
  await run('2026-10-09T17:00:00Z');
  const later = inbox(waiting.id).slice(1);
  assert.deepEqual(later.map(([u]) => u).sort((a, b) => a - b), [...new Set([...managerIds, uidOf('andrew')])].sort((a, b) => a - b), 'two business days: the managers, and the owner again');
  assert.ok(later.every(([, t]) => t === 'Enquiry waiting 2 business days: Reminder Test Unanswered'));
  assert.equal(inbox(orphan.id).length, managerIds.length, 'the unowned one is not told twice');
  // Once the managers have heard of the first, the company's second enquiry is chased in its turn.
  assert.equal(await run('2026-10-09T18:00:00Z'), '1 reminder sent');
  assert.deepEqual([remindedFor(twice.form), remindedFor(secondForm)], [['managers', 'owner'], ['owner']], 'the second enquiry, after the first was escalated');
  assert.equal(await run('2026-10-09T19:00:00Z'), 'nothing due');

  // A shipped sample: delivered on, feedback expected by; late feedback chased once a date.
  const shipped = raw.prepare(`SELECT id, shipped_at, created_by FROM samples WHERE status = 'shipped' AND shipped_at IS NOT NULL ORDER BY id LIMIT 1`).get();
  assert.ok(shipped, 'a shipped sample from the tests above');
  const delivery = (body, cookie = andrew) => call('POST', `/api/samples/${shipped.id}/delivery`, { cookie, body });
  assert.equal((await delivery({ delivered_at: '2000-01-01' })).status, 400, 'not before it shipped');
  assert.equal((await delivery({ delivered_at: addDays(today(), 1) })).status, 400, 'not in the future');
  assert.equal((await delivery({ delivered_at: 'soon' })).status, 400);
  assert.equal((await delivery({ delivered_at: today(), feedback_due_at: addDays(today(), -1) })).status, 400, 'feedback not before delivery');
  assert.equal((await delivery({ feedback_due_at: '2000-01-01' })).status, 400, 'nor before it shipped');
  const set = await delivery({ delivered_at: today() });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  assert.deepEqual([set.data.delivered_at, set.data.feedback_due_at], [today(), addDays(today(), 14)], 'feedback expected two weeks after delivery');
  assert.equal((await delivery({ delivered_at: today(), feedback_due_at: addDays(today(), 3) })).data.feedback_due_at, addDays(today(), 3));
  const closedSample = raw.prepare(`SELECT id FROM samples WHERE status = 'closed' ORDER BY id LIMIT 1`).get();
  assert.equal((await call('POST', `/api/samples/${closedSample.id}/delivery`, { cookie: andrew, body: { delivered_at: today() } })).status, 409);
  raw.prepare(`UPDATE samples SET next_followup_at = NULL, delivered_at = ?, feedback_due_at = ? WHERE id = ?`).run(addDays(today(), -10), addDays(today(), -3), shipped.id);
  assert.equal((await call('GET', `/api/samples/${shipped.id}`, { cookie: andrew })).data.overdueReason, 'feedback past due');
  const sampleInbox = () => raw.prepare(`SELECT user_id, title FROM inbox_items WHERE entity_type = 'sample' AND entity_id = ? ORDER BY id`).all(shipped.id);
  raw.prepare('UPDATE samples SET delivered_at = ?, feedback_due_at = ? WHERE id = ?').run('2026-10-01', '2026-10-05', shipped.id);
  await run('2026-10-06T17:00:00Z');
  assert.equal(sampleInbox().length, 1);
  assert.equal(sampleInbox()[0].user_id, shipped.created_by || managerIds[0]);
  assert.match(sampleInbox()[0].title, /^Sample feedback late: /);
  await run('2026-10-06T18:00:00Z');
  assert.equal(sampleInbox().length, 1, 'once for that date');
  raw.prepare('UPDATE samples SET feedback_due_at = ? WHERE id = ?').run('2026-10-06', shipped.id);
  await run('2026-10-07T17:00:00Z');
  assert.equal(sampleInbox().length, 2, 'a new date, passed too: chased again');
  // Whoever asked for it has left: the managers hear instead.
  raw.prepare('UPDATE samples SET feedback_due_at = ? WHERE id = ?').run('2026-10-07', shipped.id);
  const asker = shipped.created_by;
  if (asker) raw.prepare('UPDATE users SET active = 0 WHERE id = ?').run(asker);
  await run('2026-10-08T17:30:00Z');
  if (asker) raw.prepare('UPDATE users SET active = 1 WHERE id = ?').run(asker);
  const managersNow = raw.prepare(`SELECT id FROM users WHERE active = 1 AND role IN ('manager', 'admin') AND id != ? ORDER BY id`).all(asker ?? -1).map((u) => u.id);
  assert.deepEqual(sampleInbox().slice(2).map((r) => r.user_id).sort((a, b) => a - b), managersNow, 'not the one who has left');
}

// ---- Sign-in links: a forgotten password's way back in (James, 8 Oct 2026) ----
// Asked for with a username or an email, a link goes to the account's profile
// email. The same answer whether or not an account matched; the code kept only
// hashed and never logged; one use, 15 minutes; then a new password without
// the old one, and only then.
{
  const { hashPassword } = await import(path.join(workerDir, 'src/auth.js'));
  const { sendLinks, hashOf, LINKS_PER_ACCOUNT } = await import(path.join(workerDir, 'src/sign-in-links.js'));
  const { runWithEnv } = await import(path.join(workerDir, 'src/db.js'));
  const clearLinkLimits = () => raw.prepare(`DELETE FROM login_attempts WHERE key LIKE 'link%'`).run();
  const lenaId = Number(raw.prepare(`INSERT INTO users (username, password_hash, full_name, role) VALUES ('lena', ?, 'Lena Link', 'staff')`)
    .run(await hashPassword('lena-old-password-1')).lastInsertRowid);
  raw.prepare(`INSERT INTO user_profiles (user_id, email) VALUES (?, 'Lena.Link@example.com')`).run(lenaId);
  const linksOf = () => raw.prepare('SELECT * FROM login_links WHERE user_id = ? ORDER BY created_at').all(lenaId);

  // No mail service, no links: the sign-in page offers none, and asking says why.
  assert.equal((await call('GET', '/api/auth/options')).data.sign_in_links, false);
  assert.equal((await call('POST', '/api/auth/link-request', { body: { who: 'lena' } })).status, 503);
  assert.equal(linksOf().length, 0);

  assert.equal((await call('PUT', '/api/notify/mail', { cookie: adminC, body: { resend_key: 're_SmokeKey_123456' } })).status, 200);
  assert.equal((await call('GET', '/api/auth/options')).data.sign_in_links, true);
  const realFetch = globalThis.fetch;
  const mails = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      mails.push(JSON.parse(opts.body));
      return new Response('{"id":"x"}', { status: 200 });
    }
    return realFetch(url, opts);
  };
  const codeIn = (mail) => /\/signin#t=([A-Za-z0-9_-]{40,})/.exec(mail.text)?.[1];
  try {
    // Nobody by that name: the same answer, and nothing made or sent.
    const nobody = await call('POST', '/api/auth/link-request', { body: { who: 'nobody@example.com' } });
    assert.equal(nobody.status, 200);
    assert.equal(mails.length, 0);
    // By email, any capitals: one mail, to the profile's address, with a link.
    const asked = await call('POST', '/api/auth/link-request', { body: { who: ' LENA.link@example.com ' } });
    assert.deepEqual([asked.status, asked.data.message], [200, nobody.data.message], 'the same answer either way');
    assert.equal(mails.length, 1);
    assert.deepEqual(mails[0].to, ['Lena.Link@example.com']);
    const code = codeIn(mails[0]);
    assert.ok(code, mails[0].text);
    assert.ok(mails[0].text.includes('lena'));
    const [stored] = linksOf();
    assert.equal(stored.token_hash, await hashOf(code), 'only the hash is kept');
    assert.ok(!JSON.stringify(stored).includes(code));
    assert.equal(stored.expires_at - stored.created_at, 15 * 60 * 1000);
    const logged = raw.prepare(`SELECT * FROM notifications WHERE event = 'auth.link' ORDER BY id DESC`).get();
    assert.equal(logged.status, 'sent');
    assert.ok(!logged.body.includes(code) && !logged.subject.includes(code), 'the mail log never holds the link');

    // Spent once: signed in, and a new password needs no old one.
    const used = await call('POST', '/api/auth/link', { body: { token: code } });
    assert.equal(used.status, 200, JSON.stringify(used.data));
    assert.deepEqual([used.data.username, used.data.new_password_without_current], ['lena', true]);
    const lenaLink = String(used.setCookie).split(';')[0];
    assert.equal((await call('GET', '/api/auth/me', { cookie: lenaLink })).data.new_password_without_current, true);
    assert.equal((await call('POST', '/api/auth/link', { body: { token: code } })).status, 401, 'never twice');
    assert.equal((await call('POST', '/api/auth/change-password', { cookie: lenaLink, body: { new_password: 'short' } })).status, 400, 'the usual rules');
    assert.equal((await call('POST', '/api/auth/change-password', { cookie: lenaLink, body: { new_password: 'violet-harbor-2026' } })).status, 200);
    const relogin = await call('POST', '/api/auth/login', { body: { username: 'lena', password: 'violet-harbor-2026' } });
    assert.equal(relogin.status, 200);
    // A password sign-in still needs the current password to change it.
    const lenaPw = String(relogin.setCookie).split(';')[0];
    assert.equal((await call('GET', '/api/auth/me', { cookie: lenaPw })).data.new_password_without_current, false);
    assert.equal((await call('POST', '/api/auth/change-password', { cookie: lenaPw, body: { new_password: 'copper-lantern-777' } })).status, 400);
    assert.equal((await call('POST', '/api/auth/change-password', { cookie: lenaPw, body: { current_password: 'wrong-password-123', new_password: 'copper-lantern-777' } })).status, 401);

    // By username; using one link ends the others; an old link is refused.
    clearLinkLimits();
    await call('POST', '/api/auth/link-request', { body: { who: 'LENA' } });
    await call('POST', '/api/auth/link-request', { body: { who: 'lena' } });
    const [first, second] = mails.slice(-2).map(codeIn);
    assert.ok(first && second && first !== second);
    assert.equal((await call('POST', '/api/auth/link', { body: { token: second } })).status, 200);
    assert.equal((await call('POST', '/api/auth/link', { body: { token: first } })).status, 401, 'one used, the rest end');
    clearLinkLimits();
    const beforeOld = mails.length;
    await runWithEnv(env, () => sendLinks('lena', Date.now() - 16 * 60 * 1000));
    assert.equal(mails.length, beforeOld + 1, 'the old link was made and sent');
    assert.equal((await call('POST', '/api/auth/link', { body: { token: codeIn(mails.at(-1)) } })).status, 401, 'past its 15 minutes');

    // No more than LINKS_PER_ACCOUNT links an hour for one account; the answer does not change.
    clearLinkLimits();
    const before = mails.length;
    for (let i = 0; i < LINKS_PER_ACCOUNT + 1; i++) {
      assert.equal((await call('POST', '/api/auth/link-request', { body: { who: 'lena' } })).status, 200);
    }
    assert.equal(mails.length - before, LINKS_PER_ACCOUNT, 'no one\'s inbox can be flooded');
    // Five requests from one address in a quarter of an hour, then a wait.
    clearLinkLimits();
    for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/auth/link-request', { body: { who: `x${i}@example.com` } })).status, 200);
    assert.equal((await call('POST', '/api/auth/link-request', { body: { who: 'lena' } })).status, 429);

    // The link carries the code alone: nothing in it to edit into another name.
    clearLinkLimits();
    await call('POST', '/api/auth/link-request', { body: { who: 'lena' } });
    assert.match(mails.at(-1).text, /Sign in as lena: \S*\/signin#t=[A-Za-z0-9_-]{40,}$/m);

    // In production the mail goes after the answer (waitUntil), and still goes.
    clearLinkLimits();
    const waits = [];
    const sentBefore = mails.length;
    const early = await worker.fetch(new Request('https://aragocor.test/api/auth/link-request', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ who: 'lena' }),
    }), env, { waitUntil: (p) => waits.push(p) });
    assert.equal(early.status, 200);
    assert.equal(waits.length, 1, 'the mail was left to go after the answer');
    await Promise.all(waits);
    assert.equal(mails.length, sentBefore + 1, 'and it went');

    // One email on two accounts: one mail, a link for each, each signing in as its own.
    clearLinkLimits();
    const lena2Id = Number(raw.prepare(`INSERT INTO users (username, password_hash, full_name, role) VALUES ('lena2', ?, 'Lena Second', 'staff')`)
      .run(await hashPassword('another-old-pass-1')).lastInsertRowid);
    raw.prepare(`INSERT INTO user_profiles (user_id, email) VALUES (?, 'lena.link@example.com')`).run(lena2Id);
    const both = mails.length;
    await call('POST', '/api/auth/link-request', { body: { who: 'lena.link@example.com' } });
    assert.equal(mails.length, both + 1, 'one mail');
    const pairs = [...mails.at(-1).text.matchAll(/^ +(\w+): \S*\/signin#t=([A-Za-z0-9_-]{40,})$/gm)].map((m) => [m[1], m[2]]);
    assert.deepEqual(pairs.map((p) => p[0]).sort(), ['lena', 'lena2']);
    for (const [who, t] of pairs) assert.equal((await call('POST', '/api/auth/link', { body: { token: t } })).data.username, who);

    // A link sign-in lifts a lockout from wrong passwords, as an admin's reset does.
    clearLinkLimits();
    raw.prepare(`INSERT INTO login_attempts (key, count, first_at) VALUES ('user|lena', 20, ?) ON CONFLICT (key) DO UPDATE SET count = 20, first_at = excluded.first_at`).run(Date.now());
    assert.equal((await call('POST', '/api/auth/login', { body: { username: 'lena', password: 'violet-harbor-2026' } })).status, 429);
    const sentNow = mails.length;
    await call('POST', '/api/auth/link-request', { body: { who: 'lena' } });
    assert.equal(mails.length, sentNow + 1);
    const lift = await call('POST', '/api/auth/link', { body: { token: codeIn(mails.at(-1)) } });
    assert.equal(lift.status, 200);
    assert.equal((await call('POST', '/api/auth/login', { body: { username: 'lena', password: 'violet-harbor-2026' } })).status, 200, 'the lockout is lifted');

    // Just after a link: a new email needs no password, and the old address is told;
    // a new password is mailed to the owner.
    const fresh = String(lift.setCookie).split(';')[0];
    const toldBefore = mails.length;
    assert.equal((await call('PUT', '/api/people/me', { cookie: fresh, body: { email: 'lena.new@example.com' } })).status, 200);
    assert.deepEqual([mails.at(-1).to, mails.at(-1).subject], [['Lena.Link@example.com'], 'Your AragoCor email was changed']);
    assert.equal((await call('POST', '/api/auth/change-password', { cookie: fresh, body: { new_password: 'amber-meadow-2027' } })).status, 200);
    assert.deepEqual([mails.at(-1).to, mails.at(-1).subject], [['lena.new@example.com'], 'Your AragoCor password was changed']);
    assert.equal(mails.length, toldBefore + 2);
    // Fifteen minutes on, the old password is needed again.
    const { signToken } = await import(path.join(workerDir, 'src/auth.js'));
    const stale = `token=${await runWithEnv(env, () => signToken({ uid: lenaId, link: Math.floor(Date.now() / 1000) - 901 }))}`;
    assert.equal((await call('GET', '/api/auth/me', { cookie: stale })).data.new_password_without_current, false);
    assert.equal((await call('POST', '/api/auth/change-password', { cookie: stale, body: { new_password: 'granite-river-2028' } })).status, 400);
    assert.equal((await call('PUT', '/api/people/me', { cookie: stale, body: { email: 'lena.third@example.com' } })).status, 400, 'nor a new email');

    // Wrong current passwords from a session: twenty in an hour, then a wait. On
    // their own count, so wrong sign-ins from anyone do not stop the owner.
    const lenaNow = String((await call('POST', '/api/auth/login', { body: { username: 'lena', password: 'amber-meadow-2027' } })).setCookie).split(';')[0];
    raw.prepare(`INSERT INTO login_attempts (key, count, first_at) VALUES ('user|lena', 20, ?) ON CONFLICT (key) DO UPDATE SET count = 20, first_at = excluded.first_at`).run(Date.now());
    assert.equal((await call('PUT', '/api/people/me', { cookie: lenaNow, body: { email: 'lena.link@example.com', current_password: 'amber-meadow-2027' } })).status, 200, 'a sign-in lockout does not stop the owner');
    for (let i = 0; i < 20; i++) {
      assert.equal((await call('POST', '/api/auth/change-password', { cookie: lenaNow, body: { current_password: `wrong-guess-${i}-xyz`, new_password: 'granite-river-2028' } })).status, 401);
    }
    const guessed = await call('PUT', '/api/people/me', { cookie: lenaNow, body: { email: 'lena.fourth@example.com', current_password: 'amber-meadow-2027' } });
    assert.equal(guessed.status, 429, 'then even the right one waits');
    assert.match(guessed.data.error, /sign-in link/);
    raw.prepare(`DELETE FROM login_attempts WHERE key IN ('user|lena', ?)`).run(`pwcheck|${lenaId}`);

    // An admin who changes someone's email: the old address is told, and by whom.
    const byAdmin = mails.length;
    assert.equal((await call('PUT', `/api/people/${lenaId}`, { cookie: adminC, body: { email: 'lena.admin@example.com' } })).status, 200);
    assert.equal(mails.length, byAdmin + 1);
    assert.deepEqual(mails.at(-1).to, ['lena.link@example.com']);
    assert.match(mails.at(-1).text, /changed to lena\.admin@example\.com by admin, an admin,/);
    assert.equal((await call('PUT', `/api/people/${lenaId}`, { cookie: adminC, body: { email: 'lena.admin@example.com' } })).status, 200);
    assert.equal(mails.length, byAdmin + 1, 'nothing to tell when it stays the same');
    raw.prepare('UPDATE user_profiles SET email = ? WHERE user_id = ?').run('Lena.Link@example.com', lenaId);

    // A link that cannot be made or sent: the person hears the usual answer, the error log hears the rest.
    clearLinkLimits();
    failQueryMatching = /INSERT INTO login_links/;
    try {
      assert.equal((await call('POST', '/api/auth/link-request', { body: { who: 'lena' } })).status, 200);
    } finally {
      failQueryMatching = null;
    }
    const logged500 = raw.prepare(`SELECT * FROM error_log WHERE path = '/api/auth/link-request' ORDER BY id DESC`).get();
    assert.ok(logged500 && /could not be made or sent: injected query failure/.test(logged500.message), JSON.stringify(logged500));

    // The hourly prune takes links that ended over a day ago, and keeps the rest.
    const { pruneLoginAttempts } = await import(path.join(workerDir, 'src/login-attempts.js'));
    const nowMs = Date.now();
    raw.prepare('INSERT INTO login_links (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run('old-one', lenaId, nowMs - 3 * 864e5, nowMs - 2 * 864e5);
    raw.prepare('INSERT INTO login_links (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run('live-one', lenaId, nowMs, nowMs + 600000);
    await runWithEnv(env, () => pruneLoginAttempts());
    assert.deepEqual(['old-one', 'live-one'].map((h) => !!raw.prepare('SELECT 1 FROM login_links WHERE token_hash = ?').get(h)), [false, true]);

    // A deactivated account cannot come back in by a link.
    clearLinkLimits();
    await call('POST', '/api/auth/link-request', { body: { who: 'lena' } });
    const late = codeIn(mails.at(-1));
    raw.prepare('UPDATE users SET active = 0 WHERE id = ?').run(lenaId);
    assert.equal((await call('POST', '/api/auth/link', { body: { token: late } })).status, 401);
    clearLinkLimits();
    const quiet = mails.length;
    await call('POST', '/api/auth/link-request', { body: { who: 'lena' } });
    assert.equal(mails.length, quiet, 'nor is one sent to it');
    // Wrong codes count like wrong passwords.
    clearLinkLimits();
    for (let i = 0; i < 8; i++) await call('POST', '/api/auth/link', { body: { token: `made-up-${i}` } });
    assert.equal((await call('POST', '/api/auth/link', { body: { token: 'made-up-9' } })).status, 429);
  } finally {
    globalThis.fetch = realFetch;
    clearLinkLimits();
    await call('DELETE', '/api/notify/mail/key', { cookie: adminC });
  }
}

// ---- The Q4 2026 marketing budget on Expenses & Budgets (item 30) ------------
// James, 8 Oct 2026: "I don't see the budget anywhere"; the $3,000 version,
// approved. Migration 0015 loads it line by line, sets Marketing at $1,000 a
// month where it had none, and says approved where 0013, 0014 and the files
// said "Proposed; not yet approved", only where they still read so. The page
// shows each month's plan against the spend logged under Marketing.
{
  const m13 = fs.readFileSync(path.join(workerDir, 'migrations/0013_q4_search_campaign.sql'), 'utf8');
  const m15 = fs.readFileSync(path.join(workerDir, 'migrations/0015_q4_marketing_budget.sql'), 'utf8');
  const OLD = 'Proposed; not yet approved.';
  const NEW = 'Proposed, then approved by James Lerner on 8 Oct 2026.';
  // The pilot's notes as 0013 wrote them, which the team here had changed.
  const scratch = new DatabaseSync(':memory:');
  scratch.exec(fs.readFileSync(path.join(workerDir, 'schema.sql'), 'utf8'));
  scratch.exec(m13);
  const as13 = scratch.prepare(`SELECT notes FROM ad_campaigns WHERE name = 'Google Search pilot'`).get().notes;
  scratch.close();
  const pilotNotes = () => raw.prepare(`SELECT notes FROM ad_campaigns WHERE name = 'Google Search pilot'`).get().notes;
  const teams = pilotNotes();
  assert.ok(!teams.includes(OLD), 'the team wrote their own');
  // The files' notes as the deployed import wrote them, and a link as 0014 did.
  const fileRows = () => raw.prepare(`SELECT id, title, notes FROM asset_files WHERE tags = 'Q4 2026, marketing budget, aragocor-marketing-2026-q4' ORDER BY id`).all();
  const NEW_SENTENCE = 'It is on Expenses & Budgets: every line by month as the Q4 2026 marketing budget, and Marketing at $1,000 a month (the $3,000 over three months). Its Google Search line is also the campaign "Google Search pilot" on Marketing → Google Ads.';
  const OLD_SENTENCE = 'Its Google Search line is the planned campaign "Google Search pilot" on Marketing → Google Ads; nothing else in it is loaded anywhere, and the Marketing budget on Expenses & Budgets is unchanged.';
  const files = fileRows();
  assert.equal(files.length, 2, 'the workbook and the targets: the milestones were taken off the shelf further up');
  for (const f of files) {
    raw.prepare('UPDATE asset_files SET notes = ? WHERE id = ?').run(f.notes.replace(NEW, OLD).replace(NEW_SENTENCE, OLD_SENTENCE), f.id);
  }
  // A third copy whose notes the team rewrote: left as they wrote it.
  const teamFile = raw.prepare(`INSERT INTO asset_files (title, shelf, document_id, notes, tags) SELECT 'Targets, our notes', 'Marketing', document_id, 'Our own words; nothing about approval.', tags FROM asset_files WHERE id = ?`).run(files[0].id).lastInsertRowid;
  const workbookId = files.find((f) => f.title.includes('workbook')).id;
  assert.ok(fileRows().find((f) => f.id === workbookId).notes.includes(OLD_SENTENCE));
  const linkNotes = (url) => raw.prepare('SELECT notes FROM asset_links WHERE url = ?').get(url).notes;
  const planUrl = 'https://claude.ai/code/artifact/5569e96f-0890-4616-b57b-5bb7f8ed4402';
  assert.ok(linkNotes(planUrl).includes(OLD));
  // Marketing at the site with no budget, as on the live system.
  const marketing = () => raw.prepare(`SELECT amount FROM fixed_budgets WHERE site_code = 'CA-STK-01' AND category = 'Marketing'`).get()?.amount ?? null;
  const before = marketing();
  raw.prepare(`DELETE FROM fixed_budgets WHERE site_code = 'CA-STK-01' AND category = 'Marketing'`).run();
  const changes = () => raw.prepare(`SELECT COUNT(*) c FROM budget_changes WHERE site_code = 'CA-STK-01' AND category = 'Marketing'`).get().c;
  const changesBefore = changes();

  // As live: the pilot's notes as 0013 wrote them.
  raw.prepare(`UPDATE ad_campaigns SET notes = ? WHERE name = 'Google Search pilot'`).run(as13);
  raw.exec(m15);
  raw.exec(m15);
  assert.equal(pilotNotes(), as13.replace(OLD, NEW), 'the pilot says approved, and nothing else in its notes changes');
  assert.ok(linkNotes(planUrl).includes(NEW) && !linkNotes(planUrl).includes(OLD));
  assert.ok(linkNotes('https://claude.ai/artifact/Rggb968GE6RTT1CSB1PAnU').includes(NEW));
  const { default: sentFiles } = await import(path.join(workerDir, 'src/vault-imports/q4-2026-marketing.js'));
  for (const f of fileRows().filter((x) => x.id !== Number(teamFile))) {
    assert.equal(f.notes, sentFiles.find((x) => x.title === f.title).notes, `${f.title}: as the import now writes it`);
  }
  assert.equal(raw.prepare('SELECT notes FROM asset_files WHERE id = ?').get(teamFile).notes, 'Our own words; nothing about approval.');
  raw.prepare('DELETE FROM asset_files WHERE id = ?').run(teamFile);
  assert.equal(marketing(), 1000, 'Marketing at $1,000 a month');
  assert.equal(changes(), changesBefore + 1, 'written down once');
  assert.deepEqual({ ...raw.prepare(`SELECT amount, source, changed_by FROM budget_changes WHERE site_code = 'CA-STK-01' AND category = 'Marketing' ORDER BY id DESC LIMIT 1`).get() },
    { amount: 1000, source: 'import', changed_by: null });
  // What the team set or wrote afterwards stays.
  raw.prepare(`UPDATE ad_campaigns SET notes = ? WHERE name = 'Google Search pilot'`).run(teams);
  assert.equal((await call('PUT', '/api/budgets', { cookie: shane, body: { site_code: 'CA-STK-01', category: 'Marketing', amount: 1200 } })).status, 200);
  const changesNow = changes();
  raw.exec(m15);
  assert.deepEqual([pilotNotes(), marketing(), changes()], [teams, 1200, changesNow]);

  // The plan, line by line, as the package has it.
  const plan = raw.prepare(`SELECT * FROM budget_plans WHERE plan_key = 'aragocor-marketing-2026-q4'`).get();
  assert.deepEqual([plan.title, plan.category, plan.first_month, plan.last_month, plan.total, plan.reserve, plan.approval],
    ['Q4 2026 marketing budget', 'Marketing', '2026-10', '2026-12', 3000, 294, 'Approved by James Lerner on 8 Oct 2026']);
  const lines = raw.prepare('SELECT * FROM budget_plan_lines WHERE plan_id = ? ORDER BY position').all(plan.id);
  assert.equal(lines.length, 18);
  assert.equal(raw.prepare('SELECT COUNT(*) c FROM budget_plans').get().c, 1, 'once');
  const pkg = JSON.parse(fs.readFileSync(path.join(workerDir, 'test/fixtures/aragocor-marketing-2026-q4.json'), 'utf8'));
  assert.deepEqual(lines.map((l) => [l.line_key, l.line_group, l.item, l.total]), pkg.budget_lines.map((l) => [l.id, l.group, l.item, l.q4_usd]));
  for (const [i, l] of lines.entries()) {
    const want = pkg.budget_lines[i];
    if (want.cost_type === 'reserve') assert.equal(l.months_json, null, 'the reserve has no months');
    else assert.deepEqual(JSON.parse(l.months_json), { '2026-10': want.oct_usd, '2026-11': want.nov_usd, '2026-12': want.dec_usd }, l.line_key);
  }

  // On the page: each month planned against the spend logged under
  // Marketing on every site (drafts and other categories aside).
  const otherSite = raw.prepare(`SELECT code FROM mine_sites WHERE code <> 'CA-STK-01' LIMIT 1`).get()?.code;
  assert.ok(otherSite, 'a second site, so every site is proved');
  const loggedBefore = (await call('GET', '/api/budgets/plans?month=2026-11', { cookie: andrew })).data.plans[0].months.map((m) => m.logged);
  const logged = [
    { date: '2026-10-20', vendor: 'Google Ads', category: 'Marketing', amount: 150.25, purpose: 'Search ads, October', site_code: 'CA-STK-01' },
    { date: '2026-11-03', vendor: 'Photographer', category: 'Marketing', amount: 400, purpose: 'Product photography', site_code: otherSite },
    { date: '2026-11-04', vendor: 'Vercel', category: 'Other Operating', amount: 20, purpose: 'Not Marketing', site_code: 'CA-STK-01' },
    { date: '2026-12-02', vendor: 'Draft', category: 'Marketing', amount: 999, purpose: 'Still a draft', site_code: 'CA-STK-01', draft: true },
  ];
  for (const body of logged) assert.equal((await call('POST', '/api/expenses', { cookie: shane, body })).status, 201);
  // An entry still 'pending' from before spend was logged, not queued: not on the books, as the meters count it.
  raw.prepare(`INSERT INTO expenses (expense_number, date, vendor, category, amount, purpose, site_code, status, submitted_by) VALUES ('EXP-SMOKE-PEND', '2026-12-03', 'Old queue', 'Marketing', 77, 'Waiting for a vote', 'CA-STK-01', 'pending', (SELECT id FROM users WHERE username = 'shane'))`).run();
  const shown = await call('GET', '/api/budgets/plans?month=2026-11', { cookie: andrew });
  assert.equal(shown.status, 200, JSON.stringify(shown.data));
  assert.ok(shown.queries <= 5, `the plan took ${shown.queries} queries`);
  const [p] = shown.data.plans;
  const r2 = (x) => Math.round(x * 100) / 100;
  assert.deepEqual(p.months, [
    { month: '2026-10', planned: 1098, logged: r2(loggedBefore[0] + 150.25) },
    { month: '2026-11', planned: 1054, logged: r2(loggedBefore[1] + 400) },
    { month: '2026-12', planned: 554, logged: loggedBefore[2] },
  ], 'Marketing on both sites counts; other categories and drafts do not');
  assert.deepEqual([p.total, p.reserve, p.lines_total, p.logged_total, p.approval],
    [3000, 294, 3000, r2(loggedBefore.reduce((a, b) => a + b, 0) + 550.25), 'Approved by James Lerner on 8 Oct 2026']);
  // Spend above a month's plan, which the reserve may be paying, added up.
  assert.equal(p.above_plan, r2(p.months.reduce((a, m) => a + Math.max(0, m.logged - m.planned), 0)));
  assert.ok(!('ceiling' in p));
  assert.deepEqual(p.groups.map((g) => [g.group, g.total, g.lines.length]),
    [['Promote', 900, 2], ['Make assets', 975, 4], ['Samples', 300, 1], ['Tools and subscriptions', 531, 10], ['Reserve', 294, 1]]);
  const reserve = p.groups.at(-1).lines[0];
  assert.deepEqual([reserve.line_key, reserve.months, reserve.total], ['reserve', null, 294]);
  assert.deepEqual(p.groups[2].lines[0].months, { '2026-10': 100, '2026-11': 100, '2026-12': 100 });
  assert.ok(!('months_json' in reserve) && !('plan_id' in reserve));
  // Shown in its months only.
  assert.equal((await call('GET', '/api/budgets/plans?month=2026-10', { cookie: andrew })).data.plans.length, 1);
  assert.equal((await call('GET', '/api/budgets/plans?month=2026-12', { cookie: andrew })).data.plans.length, 1);
  for (const m of ['2026-09', '2027-01', 'nonsense']) {
    const r = await call('GET', `/api/budgets/plans?month=${m}`, { cookie: andrew });
    assert.equal(r.status, 200);
    if (m !== 'nonsense') assert.deepEqual(r.data, { month: m, plans: [] });
  }
  // Marketing's own meter reads the monthly figure.
  const meters = (await call('GET', '/api/budgets?month=2026-11&site=CA-STK-01', { cookie: andrew })).data.categories;
  assert.equal(meters.find((b) => b.category === 'Marketing').budget, 1200);

  // As it was, for what follows.
  if (before === null) raw.prepare(`DELETE FROM fixed_budgets WHERE site_code = 'CA-STK-01' AND category = 'Marketing'`).run();
  else raw.prepare(`UPDATE fixed_budgets SET amount = ? WHERE site_code = 'CA-STK-01' AND category = 'Marketing'`).run(before);
}

// ---- Backup: every table, in an order that restores -------------------------
// The JSON export is the restore path on D1, and for a while it left out the
// whole document register. So rather than check tables one at a time, check
// the rule: every table in the schema is exported unless backup.js leaves it
// out on purpose, every table a backed-up one references is exported before
// it, and each comes out whole.
const { BACKUP_TABLES, NOT_IN_BACKUP } = await import(path.join(workerDir, 'src/routes/backup.js'));
const schemaTables = raw.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
  .all().map((r) => r.name);
assert.deepEqual(
  schemaTables.filter((t) => !BACKUP_TABLES.includes(t) && !NOT_IN_BACKUP.includes(t)), [],
  'every table is in the backup, or left out of it on purpose'
);
BACKUP_TABLES.forEach((table, i) => {
  for (const { parent } of raw.prepare('SELECT "table" AS parent FROM pragma_foreign_key_list(?)').all(table)) {
    if (parent !== table) {
      const at = BACKUP_TABLES.indexOf(parent);
      assert.ok(at !== -1 && at < i, `${table} references ${parent}, which has to be exported before it`);
    }
  }
});
const backupInfo = (await call('GET', '/api/backup/info', { cookie: adminC })).data;
assert.equal(backupInfo.kind, 'json-parts');
assert.equal((await call('GET', '/api/backup', { cookie: adminC })).status, backupInfo.parts > 1 ? 409 : 200, 'no silent partial backup');
const backup = { data: { tables: {} } };
for (let part = 0; part < backupInfo.parts; part++) {
  const piece = await call('GET', `/api/backup?part=${part}`, { cookie: adminC });
  assert.equal(piece.status, 200);
  assert.ok(piece.queries <= 45, `backup part ${part} took ${piece.queries} queries`);
  Object.assign(backup.data.tables, piece.data.tables);
}
assert.deepEqual(Object.keys(backup.data.tables), BACKUP_TABLES);
for (const table of BACKUP_TABLES) {
  const expected = table === 'settings'
    ? raw.prepare(`SELECT COUNT(*) AS c FROM settings WHERE key != 'inbound_key'`).get().c
    : raw.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
  assert.equal(backup.data.tables[table].length, expected, `${table} is exported whole`);
}
// No real password hash, and no inbound key, old or new (WP-8).
{
  const { RESTORED_PASSWORD } = await import(path.join(workerDir, 'src/backups.js'));
  assert.ok(backup.data.tables.users.length > 0 && backup.data.tables.users.every((u) => u.password_hash === RESTORED_PASSWORD), 'every hash is the placeholder');
  assert.ok(!backup.data.tables.settings.some((r) => r.key === 'inbound_key'), 'the old settings row stays out');
  const whole = JSON.stringify(backup.data.tables);
  assert.ok(!whole.includes(liveInboundKey) && !whole.includes('legacy-inbound-key-from-settings'), 'neither key appears anywhere');
  assert.ok(!/pbkdf2:\d+:[0-9a-f]{32}:/.test(whole), 'no hash anywhere');
}
// The walk above filled the register, the locker and marketing, so these are
// real rows.
for (const table of ['brand_config', 'documents', 'document_revisions', 'document_approvals', 'document_files',
  'domains', 'asset_links', 'web_reports', 'ad_campaigns', 'ad_results']) {
  assert.ok(backup.data.tables[table].length > 0, `${table} has rows in the backup`);
}
assert.equal((await call('GET', '/api/backup?part=0', { cookie: nick })).status, 403, 'only an admin downloads the backup');

// And back again: the backup, as SQL (scripts/backup-to-sql.js), into an empty
// database built from schema.sql, with foreign keys on — every row returns.
{
  const { toSql } = await import(path.join(workerDir, 'scripts/backup-to-sql.js'));
  const restored = new DatabaseSync(':memory:');
  restored.exec('PRAGMA foreign_keys = ON');
  restored.exec(fs.readFileSync(path.join(workerDir, 'schema.sql'), 'utf8'));
  // schema.sql primes some tables (document numbering); the backup carries them whole.
  for (const table of BACKUP_TABLES) restored.exec(`DELETE FROM ${table}`);
  restored.exec('BEGIN');
  restored.exec(toSql({ format: 'aragocor-backup', exported_at: new Date().toISOString(), tables: backup.data.tables }));
  restored.exec('COMMIT');
  for (const table of BACKUP_TABLES) {
    assert.equal(restored.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c, backup.data.tables[table].length, `${table} restores whole`);
  }
  assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), [], 'and every reference holds');
  // Nobody signs in with a restored placeholder; the script lets one admin back in (WP-8).
  const { verifyPassword } = await import(path.join(workerDir, 'src/auth.js'));
  const { adminPasswordSql } = await import(path.join(workerDir, 'scripts/admin-password-sql.mjs'));
  const hashOf = (name) => restored.prepare('SELECT password_hash FROM users WHERE username = ?').get(name).password_hash;
  assert.equal(await verifyPassword('admin123', hashOf('admin')), false, 'a restored placeholder matches no password');
  assert.throws(() => adminPasswordSql('admin', 'short'), /at least 12/);
  assert.throws(() => adminPasswordSql("admin' OR '1'='1", 'a fine long passphrase'), /username/);
  restored.exec(adminPasswordSql('admin', 'a fine long passphrase'));
  assert.equal(await verifyPassword('a fine long passphrase', hashOf('admin')), true, 'the admin is back in');
  restored.exec(adminPasswordSql('andrew', 'a fine long passphrase'));
  assert.equal(await verifyPassword('a fine long passphrase', hashOf('andrew')), false, 'only an admin account is touched');
  restored.close();
}

// The off-site copy (WP-8) is `wrangler d1 export`: the whole database as SQL,
// one INSERT per row, receipts and COAs included. D1 refuses a statement over
// 100 KB, so scripts/offsite-to-d1.mjs rewrites it into statements that fit.
// Here: this whole database dumped exactly as D1's export writes it (its
// dumpSql, as miniflare carries it: newlines as replace(…, char(10)), a
// column list on every INSERT, the id counters, planner statistics), with a
// receipt photo, a COA and a long text too big for one statement; gzipped,
// converted by the command's own path, and loaded into an empty database with
// foreign keys on: every row, byte for byte, and the id counters.
{
  const { convert, StatementSplitter, D1_MAX_STATEMENT } = await import(path.join(workerDir, 'scripts/offsite-to-d1.mjs'));
  const zlib = await import('node:zlib');
  const { randomBytes } = await import('node:crypto');
  const photo = randomBytes(700 * 1024);
  photo[0] = 0; photo[1] = 0xff;
  const adminId = raw.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
  raw.prepare(`INSERT INTO attachments (parent_type, parent_id, filename, mime, size, data, uploaded_by) VALUES ('expense', (SELECT MIN(id) FROM expenses), 'r.jpg', 'image/jpeg', ?, ?, ?)`).run(photo.length, photo, adminId);
  raw.prepare(`INSERT INTO sample_documents (sample_id, doc_type, filename, mime, size, data, uploaded_by) VALUES ((SELECT MIN(id) FROM samples), 'coa', 'c.pdf', 'application/pdf', 800 * 1024, randomblob(800 * 1024), ?)`).run(adminId);
  raw.prepare(`INSERT INTO settings (key, value) VALUES ('wp8_long_text', ?)`).run(`it's ✓\r\n${"é'; -- /* ".repeat(20000)}`);
  raw.exec('ANALYZE');
  // D1's dumpSql, line for line.
  const quoted = (cell) => {
    let lf = false; let cr = false;
    let out = `'${cell.replace(/'|(\n)|(\r)/g, (_, n, r) => (n ? ((lf = true), '\\n') : r ? ((cr = true), '\\r') : "''"))}'`;
    if (cr) out = `replace(${out},'\\r',char(13))`;
    if (lf) out = `replace(${out},'\\n',char(10))`;
    return out;
  };
  const cellOf = (c) => (c === null ? 'NULL' : typeof c === 'number' || typeof c === 'bigint' ? String(c) : typeof c === 'string' ? quoted(c) : `X'${Buffer.from(c).toString('hex')}'`);
  const escapeId = (id) => `"${id.replace(/"/g, '""')}"`;
  const dump = ['PRAGMA defer_foreign_keys=TRUE;'];
  for (const { name, sql } of raw.prepare(`SELECT name, type, sql FROM sqlite_schema WHERE type = 'table' AND sql NOT NULL ORDER BY tbl_name = 'sqlite_sequence', rowid`).all()) {
    if (name === 'sqlite_sequence') dump.push('DELETE FROM sqlite_sequence;');
    else if (/^sqlite_stat./.test(name)) dump.push('ANALYZE sqlite_schema;');
    else if (name.startsWith('_cf_') || name.startsWith('sqlite_')) continue;
    else dump.push(/CREATE TABLE ['"].*/.test(sql) ? `CREATE TABLE IF NOT EXISTS ${sql.substring(13)};` : `${sql};`);
    const cols = raw.prepare(`PRAGMA table_info=${escapeId(name)}`).all();
    const names = cols.map((c) => escapeId(c.name)).join(',');
    const rows = raw.prepare(`SELECT ${cols.map((c) => escapeId(c.name)).join(', ')} FROM ${escapeId(name)}`);
    rows.setReadBigInts(true);
    for (const row of rows.all()) dump.push(`INSERT INTO ${escapeId(name)} (${names}) VALUES(${cols.map((c) => cellOf(row[c.name])).join(',')});`);
  }
  for (const { sql } of raw.prepare(`SELECT name, sql FROM sqlite_schema WHERE sql NOT NULL AND type IN ('index', 'trigger', 'view') ORDER BY type COLLATE NOCASE`).all()) dump.push(`${sql};`);
  const dumpText = dump.join('\n');
  assert.ok(dump.some((line) => Buffer.byteLength(line) > D1_MAX_STATEMENT), 'as exported, the file rows are too long for D1');
  // The splitter gives the same statements whatever size the pieces arrive in.
  const splitAll = (text, step) => {
    const sp = new StatementSplitter();
    const out = [];
    for (let i = 0; i < text.length; i += step) out.push(...sp.push(text.slice(i, i + step)));
    return [...out, ...sp.end()];
  };
  const reference = splitAll(dumpText, dumpText.length);
  assert.equal(reference.length, dump.length, 'one statement per line of the export');
  const sample = dumpText.slice(0, 300000);
  for (const step of [1, 3, 7, 4096]) assert.deepEqual(splitAll(sample, step), splitAll(sample, sample.length), `pieces of ${step}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-offsite-'));
  try {
    const gz = path.join(dir, 'aragocor-2031-01-01.sql.gz');
    fs.writeFileSync(gz, zlib.gzipSync(dumpText));
    const out = path.join(dir, 'restore.sql');
    const made = await convert(gz, out);
    assert.ok(made.longest < D1_MAX_STATEMENT, `every statement fits D1 (the longest is ${made.longest} bytes)`);
    assert.ok(!fs.existsSync(`${out}.part`), 'no half-written file left');
    const statements = splitAll(fs.readFileSync(out, 'utf8'), 1 << 20);
    assert.equal(statements.length, made.count);
    assert.ok(statements.every((st) => Buffer.byteLength(st) < D1_MAX_STATEMENT));
    const back = new DatabaseSync(':memory:');
    back.exec('PRAGMA foreign_keys = ON');
    back.exec('BEGIN');
    for (const st of statements) back.exec(st);
    back.exec('COMMIT');
    assert.deepEqual(back.prepare('PRAGMA foreign_key_check').all(), [], 'every reference holds');
    const tablesOf = (db) => db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid`).all().map((t) => t.name);
    const rowsOf = (db, table) => db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all()
      .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Uint8Array ? `x${Buffer.from(v).toString('hex')}` : v])));
    assert.deepEqual(tablesOf(back), tablesOf(raw), 'every table');
    for (const name of tablesOf(raw)) assert.deepEqual(rowsOf(back, name), rowsOf(raw, name), `${name} comes back exactly`);
    assert.equal(back.prepare('SELECT typeof(data) AS t FROM attachments ORDER BY id DESC LIMIT 1').get().t, 'blob', 'a file is still a file');
    const seqs = (db) => db.prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name').all().map((q) => ({ ...q }));
    assert.deepEqual(seqs(back), seqs(raw), 'no id is handed out twice');
    const indexes = (db) => db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name`).all().map((q) => ({ ...q }));
    assert.deepEqual(indexes(back), indexes(raw), 'and the indexes');
    back.close();
    // A dump that does not load leaves no output behind.
    const bad = path.join(dir, 'bad.sql');
    fs.writeFileSync(bad, 'CREATE TABLE t (a);\nINSERT INTO nowhere VALUES (1);\n');
    await assert.rejects(convert(bad, path.join(dir, 'bad-out.sql')), /did not load at: INSERT INTO nowhere/);
    assert.ok(!fs.existsSync(path.join(dir, 'bad-out.sql')) && !fs.existsSync(path.join(dir, 'bad-out.sql.part')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log('WORKER SMOKE TEST PASSED');
for (const s of ['', '-wal', '-shm']) fs.rmSync(dbPath + s, { force: true });
