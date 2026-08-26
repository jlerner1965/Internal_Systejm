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
const bound = (sql, params) => ({
  _sql: sql,
  _params: params,
  first: async () => raw.prepare(sql).get(...params) ?? null,
  all: async () => ({ results: raw.prepare(sql).all(...params) }),
  run: async () => {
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
      for (const s of stmts) out.push(await s.run());
      raw.exec('COMMIT');
      return out;
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  },
};
const env = { DB, JWT_SECRET: 'smoke-test-secret' };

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
  const res = await worker.fetch(req, env, {});
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, setCookie: res.headers.get('set-cookie') };
};
const login = async (username) => {
  const r = await call('POST', '/api/auth/login', { body: { username, password: `${username}123` } });
  assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.data)}`);
  return String(r.setCookie).split(';')[0];
};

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

// pull: staff blocked; lot required; deducts tagged stock
assert.equal((await call('POST', `/api/samples/${s1.data.id}/pull`, { cookie: andrew, body: { warehouse_id: plant.id, lot_no: 'L1' } })).status, 403);
assert.equal((await call('POST', `/api/samples/${s1.data.id}/pull`, { cookie: shane, body: { warehouse_id: plant.id } })).status, 400);
const stockBefore = raw.prepare(
  `SELECT IFNULL(SUM(CASE type WHEN 'in' THEN quantity WHEN 'out' THEN -quantity ELSE quantity END),0) s FROM stock_movements WHERE mineral_id=? AND warehouse_id=?`
).get(bulk.id, plant.id).s;
const pulled = await call('POST', `/api/samples/${s1.data.id}/pull`, { cookie: shane, body: { warehouse_id: plant.id, lot_no: 'LOT-81', date: '2026-08-20' } });
assert.equal(pulled.status, 200, JSON.stringify(pulled.data));
assert.equal(pulled.data.status, 'pulled');
const stockAfter = raw.prepare(
  `SELECT IFNULL(SUM(CASE type WHEN 'in' THEN quantity WHEN 'out' THEN -quantity ELSE quantity END),0) s FROM stock_movements WHERE mineral_id=? AND warehouse_id=?`
).get(bulk.id, plant.id).s;
assert.equal(Math.round((stockBefore - stockAfter) * 1e4) / 1e4, 0.0227);
const mv = raw.prepare(`SELECT * FROM stock_movements WHERE source='sample' AND reference=?`).get(s1.data.sample_no);
assert.ok(mv && mv.type === 'out');

// ship: tracking + COA gates, +7 day follow-up
assert.equal((await call('POST', `/api/samples/${s1.data.id}/ship`, { cookie: shane, body: {} })).status, 400);
assert.equal((await call('POST', `/api/samples/${s1.data.id}/ship`, { cookie: shane, body: { tracking_number: 'T1' } })).status, 409);
const pdfB64 = Buffer.from('%PDF-1.4 tiny').toString('base64');
const badDoc = await call('POST', `/api/samples/${s1.data.id}/documents`, { cookie: shane, body: { doc_type: 'contract', filename: 'x.pdf', mime: 'application/pdf', data_base64: pdfB64 } });
assert.equal(badDoc.status, 400);
const coaUp = await call('POST', `/api/samples/${s1.data.id}/documents`, { cookie: shane, body: { doc_type: 'coa', filename: 'coa.pdf', mime: 'application/pdf', data_base64: pdfB64 } });
assert.equal(coaUp.status, 201, JSON.stringify(coaUp.data));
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

// metrics endpoint: shape + seeded fixtures
const metrics = await call('GET', '/api/samples/metrics', { cookie: andrew });
assert.equal(metrics.status, 200);
for (const k of ['pipeline', 'overdue', 'staleShipped', 'followupsDue', 'funnel']) assert.ok(k in metrics.data, k);
assert.equal(metrics.data.funnel.length, 6);
assert.ok(metrics.data.overdue.some((s) => s.sample_no === 'SMP-CA-STK-01-0003'));
assert.ok(metrics.data.staleShipped.some((s) => s.sample_no === 'SMP-CA-STK-01-0001'));
assert.ok(metrics.data.followupsDue.some((s) => s.sample_no === 'SMP-CA-STK-01-0002'));

// QuickBooks export: the pulled sample becomes a Marketing line; its movement is protected
const sQb = await call('POST', '/api/samples', { cookie: andrew, body: { customer_id: geo.id, mineral_id: bulk.id, quantity_lb: 50, purpose: 'QB export check' } });
assert.equal(sQb.status, 201);
await call('POST', `/api/samples/${sQb.data.id}/pull`, { cookie: shane, body: { warehouse_id: plant.id, lot_no: 'LOT-QB', date: '2026-03-15' } });
const csvRes = await worker.fetch(new Request('https://aragocor.test/api/backup/quickbooks/expenses.csv?month=2026-03', { headers: { Cookie: nick } }), env, {});
assert.equal(csvRes.status, 200);
const csvText = await csvRes.text();
assert.ok(csvText.includes(`${sQb.data.sample_no},Sample program,Marketing,5.90`), csvText);
const bankText = await (await worker.fetch(new Request('https://aragocor.test/api/backup/quickbooks/bank.csv?month=2026-03', { headers: { Cookie: nick } }), env, {})).text();
assert.ok(!bankText.includes(sQb.data.sample_no), 'non-cash lines stay out of the bank feed');
const mvQb = raw.prepare(`SELECT id FROM stock_movements WHERE source='sample' AND reference=?`).get(sQb.data.sample_no);
const delMv = await call('DELETE', `/api/inventory/movements/${mvQb.id}`, { cookie: shane });
assert.equal(delMv.status, 409);

console.log('WORKER SMOKE TEST PASSED');
for (const s of ['', '-wal', '-shm']) fs.rmSync(dbPath + s, { force: true });
