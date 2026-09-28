// Samples program — status rules, enforced server-side. Boots the real app
// (schema + demo seed + routes + auth) against a scratch database and drives
// it over HTTP, so role checks and validations are exercised end to end.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-samples-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app');
const { get, run } = require('../src/db');
const svc = require('../src/services');

let base;
let server;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => resolve());
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

// ---- tiny HTTP client with a session cookie ---------------------------------
async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  const call = async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method,
      headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  };
  call.cookie = cookie; // for raw (non-JSON) fetches like the CSV exports
  return call;
}

// Demo-seed lookups by stable business keys (never by raw ids).
const mineralByCode = (code) => get('SELECT * FROM minerals WHERE code = ?', code);
const warehouseByName = (name) => get('SELECT * FROM warehouses WHERE name = ?', name);
const customerByName = (name) => get('SELECT * FROM customers WHERE name = ?', name);
const stockOf = (mineralId, warehouseId) => svc.stockOf(mineralId, warehouseId);

const attachCoa = (sampleId, uploadedBy = 1) =>
  run(
    `INSERT INTO sample_documents (sample_id, doc_type, filename, mime, size, data, uploaded_by)
     VALUES (?, 'coa', 'coa.pdf', 'application/pdf', 3, X'000102', ?)`,
    sampleId, uploadedBy
  );

const newSampleBody = (over = {}) => ({
  customer_id: customerByName('GEO').id,
  mineral_id: mineralByCode('ARG-B').id,
  quantity_lb: 50,
  purpose: 'Reef substrate evaluation',
  ...over,
});

// ---- auto-approval ----------------------------------------------------------

test('≤ 50 lb of a standard grade auto-approves; sample_no is SMP-<site>-<seq>', async () => {
  const andrew = await login('andrew');
  const r1 = await andrew('POST', '/samples', newSampleBody());
  assert.equal(r1.status, 201);
  assert.equal(r1.data.status, 'approved');
  assert.equal(r1.data.auto_approved, 1);
  assert.equal(r1.data.approved_by, null);
  assert.ok(r1.data.approved_at, 'auto-approval stamps approved_at');
  const m = /^SMP-CA-STK-01-(\d{4})$/.exec(r1.data.sample_no);
  assert.ok(m, `sample_no follows SMP-<site>-<seq>: ${r1.data.sample_no}`);
  const r2 = await andrew('POST', '/samples', newSampleBody());
  assert.equal(
    r2.data.sample_no,
    `SMP-CA-STK-01-${String(Number(m[1]) + 1).padStart(4, '0')}`,
    'per-site sequence increments'
  );
});

test('over 50 lb needs an approver: staff blocked, manager approves', async () => {
  const andrew = await login('andrew');
  const nick = await login('nick');
  const created = await andrew('POST', '/samples', newSampleBody({ quantity_lb: 51 }));
  assert.equal(created.data.status, 'requested');
  assert.equal(created.data.auto_approved, 0);
  const denied = await andrew('POST', `/samples/${created.data.id}/approve`, {});
  assert.equal(denied.status, 403, 'staff cannot approve');
  const approved = await nick('POST', `/samples/${created.data.id}/approve`, {});
  assert.equal(approved.status, 200);
  assert.equal(approved.data.status, 'approved');
  assert.equal(approved.data.approved_by_name, 'Nick (Finance)');
});

test('a specialty (non-standard) grade never auto-approves, even at 5 lb', async () => {
  run(`UPDATE minerals SET standard_grade = 0 WHERE code = 'ARG-F'`);
  const andrew = await login('andrew');
  const r = await andrew('POST', '/samples', newSampleBody({ mineral_id: mineralByCode('ARG-F').id, quantity_lb: 5 }));
  assert.equal(r.data.status, 'requested');
});

test('no deciding your own request', async () => {
  const nick = await login('nick');
  const shane = await login('shane');
  const created = await nick('POST', '/samples', newSampleBody({ quantity_lb: 200 }));
  assert.equal(created.data.status, 'requested');
  const self = await nick('POST', `/samples/${created.data.id}/approve`, {});
  assert.equal(self.status, 409);
  assert.match(self.data.error, /your own sample request/);
  const other = await shane('POST', `/samples/${created.data.id}/approve`, {});
  assert.equal(other.status, 200);
});

test('rejecting requires a reason and is terminal', async () => {
  const andrew = await login('andrew');
  const nick = await login('nick');
  const created = await andrew('POST', '/samples', newSampleBody({ quantity_lb: 300 }));
  const noReason = await nick('POST', `/samples/${created.data.id}/reject`, {});
  assert.equal(noReason.status, 400);
  assert.match(noReason.data.error, /explanation is required/);
  const rejected = await nick('POST', `/samples/${created.data.id}/reject`, { reason: 'No stock to spare this month' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.status, 'rejected');
  assert.equal(rejected.data.decline_reason, 'No stock to spare this month');
  const again = await nick('POST', `/samples/${created.data.id}/approve`, {});
  assert.equal(again.status, 409, 'a decided sample cannot be re-decided');
});

// ---- pull -------------------------------------------------------------------

test('pull: manager-only, approved-only, lot required, values the material, never touches stock', async () => {
  const andrew = await login('andrew');
  const shane = await login('shane');
  const bulk = mineralByCode('ARG-B');
  const plant = warehouseByName('Stockton Plant Warehouse');
  const pad = warehouseByName('Port of Stockton — Pad');

  const requested = await andrew('POST', '/samples', newSampleBody({ quantity_lb: 500 }));
  const early = await shane('POST', `/samples/${requested.data.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-1' });
  assert.equal(early.status, 409, 'cannot pull before approval');

  const sample = (await andrew('POST', '/samples', newSampleBody())).data; // auto-approved
  const staffPull = await andrew('POST', `/samples/${sample.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-1' });
  assert.equal(staffPull.status, 403, 'staff cannot pull');

  const noLot = await shane('POST', `/samples/${sample.id}/pull`, { warehouse_id: plant.id });
  assert.equal(noLot.status, 400);
  assert.match(noLot.data.error, /lot number/i);

  // Stock is not kept day to day, so a pull is never refused for want of a
  // recorded balance: the pad holds no bulk product, and the pull goes through.
  const before = stockOf(bulk.id, plant.id);
  const pulled = await shane('POST', `/samples/${sample.id}/pull`, { warehouse_id: pad.id, lot_no: 'LOT-2026-081', date: '2026-08-20' });
  assert.equal(pulled.status, 200, JSON.stringify(pulled.data));
  assert.equal(pulled.data.status, 'pulled');
  assert.equal(pulled.data.lot_no, 'LOT-2026-081');
  assert.equal(pulled.data.unit_value, bulk.price_per_unit, 'value snapshot taken at pull');
  assert.equal(stockOf(bulk.id, plant.id), before, 'stock untouched');
  assert.equal(get(`SELECT COUNT(*) AS c FROM stock_movements WHERE source = 'sample' AND reference = ?`, sample.sample_no).c, 0, 'no movement written');

  // The warehouse is optional — a note, not a ledger account.
  const bare = (await andrew('POST', '/samples', newSampleBody())).data;
  const noWarehouse = await shane('POST', `/samples/${bare.id}/pull`, { lot_no: 'LOT-NW' });
  assert.equal(noWarehouse.status, 200, JSON.stringify(noWarehouse.data));
  assert.equal(noWarehouse.data.warehouse_id, null);
  const unknown = await shane('POST', `/samples/${(await andrew('POST', '/samples', newSampleBody())).data.id}/pull`, { warehouse_id: 99999, lot_no: 'LOT-X' });
  assert.equal(unknown.status, 400);
});

// ---- ship -------------------------------------------------------------------

test('ship: pulled-only, requires COA document and tracking number, schedules follow-up +7 days', async () => {
  const andrew = await login('andrew');
  const shane = await login('shane');
  const plant = warehouseByName('Stockton Plant Warehouse');

  const sample = (await andrew('POST', '/samples', newSampleBody())).data;
  const beforePull = await shane('POST', `/samples/${sample.id}/ship`, { tracking_number: '1Z999' });
  assert.equal(beforePull.status, 409, 'cannot ship before pulling');

  await shane('POST', `/samples/${sample.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-3' });
  const noTracking = await shane('POST', `/samples/${sample.id}/ship`, {});
  assert.equal(noTracking.status, 400);
  assert.match(noTracking.data.error, /tracking number/i);

  const noCoa = await shane('POST', `/samples/${sample.id}/ship`, { tracking_number: '1Z999AA10123456784' });
  assert.equal(noCoa.status, 409);
  assert.match(noCoa.data.error, /COA/);

  attachCoa(sample.id);
  const shipped = await shane('POST', `/samples/${sample.id}/ship`, {
    carrier: 'UPS Ground', tracking_number: '1Z999AA10123456784', date: '2026-08-21',
  });
  assert.equal(shipped.status, 200);
  assert.equal(shipped.data.status, 'shipped');
  assert.equal(shipped.data.shipped_at, '2026-08-21');
  assert.equal(shipped.data.next_followup_at, '2026-08-28', 'first follow-up lands shipped_at + 7 days');
  assert.equal(shipped.data.tracking_number, '1Z999AA10123456784');
});

// ---- follow-ups -------------------------------------------------------------

test('follow-ups log on shipped samples and move the reminder date', async () => {
  const andrew = await login('andrew');
  const shane = await login('shane');
  const plant = warehouseByName('Stockton Plant Warehouse');

  const sample = (await andrew('POST', '/samples', newSampleBody())).data;
  const tooEarly = await andrew('POST', `/samples/${sample.id}/followups`, { summary: 'Called ahead' });
  assert.equal(tooEarly.status, 409, 'no follow-ups before shipping');

  await shane('POST', `/samples/${sample.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-4' });
  attachCoa(sample.id);
  await shane('POST', `/samples/${sample.id}/ship`, { tracking_number: 'TRK-1', date: '2026-08-10' });

  const logged = await andrew('POST', `/samples/${sample.id}/followups`, {
    date: '2026-08-18', method: 'email', summary: 'Sent lab contact the spec sheet', next_followup_at: '2026-08-25',
  });
  assert.equal(logged.status, 200);
  assert.equal(logged.data.followups.length, 1);
  assert.equal(logged.data.followups[0].method, 'email');
  assert.equal(logged.data.next_followup_at, '2026-08-25', 'reminder moves to the logged next date');

  const last = await andrew('POST', `/samples/${sample.id}/followups`, {
    date: '2026-08-25', method: 'call', summary: 'They are running the trial now', next_followup_at: '',
  });
  assert.equal(last.data.next_followup_at, null, 'empty next date clears the reminder');
});

// ---- close ------------------------------------------------------------------

test('closing requires an outcome; a linked order must belong to the account', async () => {
  const andrew = await login('andrew');
  const shane = await login('shane');
  const plant = warehouseByName('Stockton Plant Warehouse');
  const geo = customerByName('GEO');

  const requested = await andrew('POST', '/samples', newSampleBody({ quantity_lb: 400 }));
  const closeRequested = await andrew('POST', `/samples/${requested.data.id}/close`, { outcome: 'no_response' });
  assert.equal(closeRequested.status, 409, 'an undecided request is decided, not closed');

  const sample = (await andrew('POST', '/samples', newSampleBody())).data;
  await shane('POST', `/samples/${sample.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-5' });
  attachCoa(sample.id);
  await shane('POST', `/samples/${sample.id}/ship`, { tracking_number: 'TRK-2' });

  const noOutcome = await andrew('POST', `/samples/${sample.id}/close`, {});
  assert.equal(noOutcome.status, 400);
  assert.match(noOutcome.data.error, /outcome/);
  const badOutcome = await andrew('POST', `/samples/${sample.id}/close`, { outcome: 'maybe' });
  assert.equal(badOutcome.status, 400);

  const foreignOrder = get(
    'SELECT o.id FROM orders o WHERE o.customer_id != ? LIMIT 1', geo.id
  );
  const wrongOrder = await andrew('POST', `/samples/${sample.id}/close`, { outcome: 'trial_order', order_id: foreignOrder.id });
  assert.equal(wrongOrder.status, 409);
  assert.match(wrongOrder.data.error, /different account/);

  const geoOrder = get('SELECT id, order_number FROM orders WHERE customer_id = ? LIMIT 1', geo.id);
  const closed = await andrew('POST', `/samples/${sample.id}/close`, {
    outcome: 'trial_order', order_id: geoOrder.id, outcome_notes: 'Standing monthly add-on', date: '2026-08-24',
  });
  assert.equal(closed.status, 200);
  assert.equal(closed.data.status, 'closed');
  assert.equal(closed.data.outcome, 'trial_order');
  assert.equal(closed.data.order_number, geoOrder.order_number);
  assert.equal(closed.data.next_followup_at, null, 'closing clears the reminder');

  const reclose = await andrew('POST', `/samples/${sample.id}/close`, { outcome: 'no_response' });
  assert.equal(reclose.status, 409, 'closed is terminal');
});

// ---- customer rejection, segment & pipeline stage ---------------------------

test('customer rejection needs a coded reason; success advances the account pipeline', async () => {
  const andrew = await login('andrew');
  const shane = await login('shane');
  const plant = warehouseByName('Stockton Plant Warehouse');

  const badSegment = await andrew('POST', '/samples', newSampleBody({ segment: 'aerospace' }));
  assert.equal(badSegment.status, 400, 'unknown segments are refused');

  const created = await andrew('POST', '/samples', newSampleBody({
    customer_id: undefined, segment: 'water_treatment', ship_to: 'Pilot plant dock 3',
    new_account: { name: 'Cascade Water Works' },
  }));
  assert.equal(created.status, 201);
  assert.equal(created.data.segment, 'water_treatment');
  assert.equal(created.data.ship_to, 'Pilot plant dock 3');
  const account = customerByName('Cascade Water Works');
  assert.equal(account.pipeline_stage, 'sampling', 'requesting a sample marks the account sampling');

  await shane('POST', `/samples/${created.data.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-PIPE' });
  attachCoa(created.data.id);
  await shane('POST', `/samples/${created.data.id}/ship`, { tracking_number: 'TRK-PIPE' });

  const noReason = await andrew('POST', `/samples/${created.data.id}/close`, { outcome: 'rejected' });
  assert.equal(noReason.status, 400);
  assert.match(noReason.data.error, /reason/);
  const badReason = await andrew('POST', `/samples/${created.data.id}/close`, { outcome: 'rejected', rejection_reason: 'meh' });
  assert.equal(badReason.status, 400);
  const closed = await andrew('POST', `/samples/${created.data.id}/close`, { outcome: 'rejected', rejection_reason: 'price' });
  assert.equal(closed.status, 200);
  assert.equal(closed.data.rejection_reason, 'price');
  assert.equal(customerByName('Cascade Water Works').pipeline_stage, 'sampling', 'a rejection never advances the pipeline');

  // spec_approved advances the stage; a trial order makes it a customer.
  const second = (await andrew('POST', '/samples', newSampleBody({ customer_id: account.id, segment: 'water_treatment' }))).data;
  await shane('POST', `/samples/${second.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-PIPE2' });
  attachCoa(second.id);
  await shane('POST', `/samples/${second.id}/ship`, { tracking_number: 'TRK-PIPE2' });
  await andrew('POST', `/samples/${second.id}/close`, { outcome: 'spec_approved' });
  assert.equal(customerByName('Cascade Water Works').pipeline_stage, 'spec_approved');

  const third = (await andrew('POST', '/samples', newSampleBody({ customer_id: account.id, segment: 'water_treatment' }))).data;
  await shane('POST', `/samples/${third.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-PIPE3' });
  attachCoa(third.id);
  await shane('POST', `/samples/${third.id}/ship`, { tracking_number: 'TRK-PIPE3' });
  await andrew('POST', `/samples/${third.id}/close`, { outcome: 'trial_order' });
  assert.equal(customerByName('Cascade Water Works').pipeline_stage, 'customer');

  const segmentFilter = await andrew('GET', '/samples?segment=water_treatment');
  assert.ok(segmentFilter.data.some((s) => s.id === created.data.id), 'segment filter finds the sample');
  assert.ok(segmentFilter.data.every((s) => s.segment === 'water_treatment'));
});

// ---- rejection reason / inline account / misc -------------------------------

test('inline account creation makes the customer and contact with the sample', async () => {
  const andrew = await login('andrew');
  const created = await andrew('POST', '/samples', newSampleBody({
    customer_id: undefined,
    new_account: { name: 'Sierra Glassworks', email: 'lab@sierraglass.example', country: 'USA — NV' },
    new_contact: { name: 'Imani Cole', title: 'Materials Lab Lead' },
    purpose: 'Glass-grade evaluation',
  }));
  assert.equal(created.status, 201);
  assert.equal(created.data.customer_name, 'Sierra Glassworks');
  assert.equal(created.data.contact_name, 'Imani Cole');
  const account = customerByName('Sierra Glassworks');
  assert.ok(account, 'customer row created');
  assert.ok(get('SELECT id FROM contacts WHERE customer_id = ? AND name = ?', account.id, 'Imani Cole'));

  const dupe = await andrew('POST', '/samples', newSampleBody({
    customer_id: undefined, new_account: { name: 'Sierra Glassworks' },
  }));
  assert.equal(dupe.status, 409);
  assert.match(dupe.data.error, /already exists/);
});

test('unit conversion: tonnes for bulk products, bags for the 50 lb SKU', () => {
  assert.equal(svc.sampleDeduction({ unit: 't' }, 50), 0.0227);
  assert.equal(svc.sampleDeduction({ unit: 't' }, 500), 0.2268);
  assert.equal(svc.sampleDeduction({ unit: 'bag' }, 100), 2);
  assert.equal(svc.sampleDeduction({ unit: 't' }, 0.1), 0.0001, 'never rounds to zero');
});

test('overdue flags: a stalled request shows up in the overdue filter', async () => {
  const andrew = await login('andrew');
  const created = await andrew('POST', '/samples', newSampleBody({ quantity_lb: 999, purpose: 'Stalled request' }));
  run(`UPDATE samples SET created_at = datetime('now', '-3 day') WHERE id = ?`, created.data.id);
  const overdue = await andrew('GET', '/samples?overdue=1');
  const found = overdue.data.find((s) => s.id === created.data.id);
  assert.ok(found, 'stalled request is flagged');
  assert.match(found.overdueReason, /awaiting approval/);
});

test('documents API: types, caps, and the COA ship gate end to end', async () => {
  const andrew = await login('andrew');
  const shane = await login('shane');
  const admin = await login('admin');
  const plant = warehouseByName('Stockton Plant Warehouse');
  const pdf = { filename: 'doc.pdf', mime: 'application/pdf', data_base64: Buffer.from('%PDF-1.4 tiny').toString('base64') };

  const sample = (await andrew('POST', '/samples', newSampleBody())).data; // auto-approved

  const spec = await andrew('POST', `/samples/${sample.id}/documents`, { doc_type: 'spec_sheet', ...pdf });
  assert.equal(spec.status, 201);
  assert.equal(spec.data.doc_type, 'spec_sheet');

  const badType = await andrew('POST', `/samples/${sample.id}/documents`, { doc_type: 'contract', ...pdf });
  assert.equal(badType.status, 400);
  const badMime = await andrew('POST', `/samples/${sample.id}/documents`, { ...pdf, doc_type: 'coa', mime: 'application/zip' });
  assert.equal(badMime.status, 400);
  const empty = await andrew('POST', `/samples/${sample.id}/documents`, { doc_type: 'coa', filename: 'x.pdf', mime: 'application/pdf', data_base64: '' });
  assert.equal(empty.status, 400);
  const oversize = await andrew('POST', `/samples/${sample.id}/documents`, {
    doc_type: 'coa', filename: 'big.pdf', mime: 'application/pdf',
    data_base64: Buffer.alloc(850001).toString('base64'),
  });
  assert.equal(oversize.status, 400);
  assert.match(oversize.data.error, /too large/);

  await shane('POST', `/samples/${sample.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-DOC' });
  const noCoa = await shane('POST', `/samples/${sample.id}/ship`, { tracking_number: 'TRK-DOC' });
  assert.equal(noCoa.status, 409, 'spec sheet alone does not satisfy the COA gate');

  const coa = await shane('POST', `/samples/${sample.id}/documents`, { doc_type: 'coa', ...pdf, filename: 'COA-LOT-DOC.pdf' });
  assert.equal(coa.status, 201);
  const shipped = await shane('POST', `/samples/${sample.id}/ship`, { tracking_number: 'TRK-DOC' });
  assert.equal(shipped.status, 200, 'the uploaded COA unlocks shipping');

  const notAdmin = await shane('DELETE', `/samples/${sample.id}/documents/${coa.data.id}`);
  assert.equal(notAdmin.status, 403);
  const lockedNow = await admin('DELETE', `/samples/${sample.id}/documents/${coa.data.id}`);
  assert.equal(lockedNow.status, 409, 'shipped samples keep their documents');

  const download = await fetch(`${base}/api/samples/${sample.id}/documents/${coa.data.id}`);
  assert.equal(download.status, 401, 'documents are behind auth');

  const second = (await andrew('POST', '/samples', newSampleBody())).data;
  const doc2 = await andrew('POST', `/samples/${second.id}/documents`, { doc_type: 'sds', ...pdf });
  const removed = await admin('DELETE', `/samples/${second.id}/documents/${doc2.data.id}`);
  assert.equal(removed.status, 200, 'admins can remove a wrong upload before shipping');

  for (let i = 0; i < 9; i++) {
    const r = await andrew('POST', `/samples/${second.id}/documents`, { doc_type: 'other', ...pdf, filename: `f${i}.pdf` });
    assert.equal(r.status, 201);
  }
  const overCap = await andrew('POST', `/samples/${second.id}/documents`, { doc_type: 'other', ...pdf, filename: 'f10.pdf' });
  assert.equal(overCap.status, 201, '10th document still fits');
  const rejectedCap = await andrew('POST', `/samples/${second.id}/documents`, { doc_type: 'other', ...pdf, filename: 'f11.pdf' });
  assert.equal(rejectedCap.status, 400);
  assert.match(rejectedCap.data.error, /No more than 10/);

  const nick = await login('nick');
  const toReject = (await andrew('POST', '/samples', newSampleBody({ quantity_lb: 700 }))).data;
  await nick('POST', `/samples/${toReject.id}/reject`, { reason: 'Not this month' });
  const onRejected = await andrew('POST', `/samples/${toReject.id}/documents`, { doc_type: 'coa', ...pdf });
  assert.equal(onRejected.status, 409, 'no documents on a rejected sample');
});

test('deleting: admin-only, and never after stock moved', async () => {
  const andrew = await login('andrew');
  const shane = await login('shane');
  const admin = await login('admin');
  const plant = warehouseByName('Stockton Plant Warehouse');

  const pulled = (await andrew('POST', '/samples', newSampleBody())).data;
  await shane('POST', `/samples/${pulled.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-6' });
  const blocked = await admin('DELETE', `/samples/${pulled.id}`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.error, /part of the record/);

  const fresh = (await andrew('POST', '/samples', newSampleBody({ quantity_lb: 800 }))).data;
  const notAdmin = await shane('DELETE', `/samples/${fresh.id}`);
  assert.equal(notAdmin.status, 403);
  const gone = await admin('DELETE', `/samples/${fresh.id}`);
  assert.equal(gone.status, 200);
  assert.equal(get('SELECT COUNT(*) AS c FROM samples WHERE id = ?', fresh.id).c, 0);
});

test('QuickBooks: pulled samples export as Marketing lines, valued from the sample itself', async () => {
  const andrew = await login('andrew');
  const shane = await login('shane');
  const nick = await login('nick');
  const plant = warehouseByName('Stockton Plant Warehouse');
  const bulk = mineralByCode('ARG-B');

  // Pull into an otherwise-empty ledger month so the CSV is fully predictable.
  const sample = (await andrew('POST', '/samples', newSampleBody())).data;
  await shane('POST', `/samples/${sample.id}/pull`, { warehouse_id: plant.id, lot_no: 'LOT-QB', date: '2026-03-15' });
  const notPulled = (await andrew('POST', '/samples', newSampleBody())).data; // approved, never pulled

  const staffCsv = await fetch(`${base}/api/backup/quickbooks/expenses.csv?month=2026-03`, { headers: { Cookie: andrew.cookie } });
  assert.equal(staffCsv.status, 403, 'exports stay manager-gated');

  const res = await fetch(`${base}/api/backup/quickbooks/expenses.csv?month=2026-03`, { headers: { Cookie: nick.cookie } });
  assert.equal(res.status, 200);
  const lines = (await res.text()).trim().split('\r\n');
  assert.equal(lines.length, 2, 'header plus exactly the one pulled sample');
  assert.equal(lines[0], 'Date,RefNumber,Vendor,Category,Amount,Memo,Class,ReceiptRef');
  const expected = (0.0227 * bulk.price_per_unit).toFixed(2);
  assert.equal(
    lines[1],
    `03/15/2026,${sample.sample_no},Sample program,Marketing,${expected},` +
      `50 lb Aragonite — Bulk to GEO — sample material at pull-time list value,CA-STK-01,LOT-QB`
  );
  assert.ok(!lines.join('\n').includes(notPulled.sample_no), 'unpulled samples are not ledger events');

  const bank = await (await fetch(`${base}/api/backup/quickbooks/bank.csv?month=2026-03`, { headers: { Cookie: nick.cookie } })).text();
  assert.ok(!bank.includes(sample.sample_no), 'non-cash sample lines stay out of the bank feed');
});

test('metrics: pipeline, attention lists, and the cohort funnel', async () => {
  const andrew = await login('andrew');
  const m = (await andrew('GET', '/samples/metrics')).data;
  for (const k of ['pipeline', 'overdue', 'staleShipped', 'followupsDue', 'funnel']) {
    assert.ok(k in m, `metrics has ${k}`);
  }
  assert.equal(m.funnel.length, 6);

  // Seeded fixtures: 0003 stalled in approval, 0004 approved-not-pulled,
  // 0001 stale AND past its follow-up, 0002 due later this week.
  const nos = (list) => list.map((s) => s.sample_no);
  assert.ok(nos(m.overdue).includes('SMP-CA-STK-01-0003'));
  assert.match(m.overdue.find((s) => s.sample_no === 'SMP-CA-STK-01-0003').overdueReason, /awaiting approval/);
  assert.ok(nos(m.overdue).includes('SMP-CA-STK-01-0004'));
  assert.match(m.overdue.find((s) => s.sample_no === 'SMP-CA-STK-01-0004').overdueReason, /not pulled/);
  assert.ok(nos(m.staleShipped).includes('SMP-CA-STK-01-0001'));
  assert.ok(m.staleShipped.find((s) => s.sample_no === 'SMP-CA-STK-01-0001').days_shipped >= 30);
  assert.ok(nos(m.followupsDue).includes('SMP-CA-STK-01-0002'), 'follow-up later this week is listed');
  assert.ok(nos(m.followupsDue).includes('SMP-CA-STK-01-0001'), 'past-due follow-ups stay on the due list');

  const totals = m.funnel.reduce(
    (acc, r) => ({ requested: acc.requested + r.requested, shipped: acc.shipped + r.shipped, converted: acc.converted + r.converted }),
    { requested: 0, shipped: 0, converted: 0 }
  );
  assert.ok(totals.requested >= 8, 'the seed cohort is in the funnel');
  assert.ok(totals.shipped >= 3);
  assert.ok(totals.converted >= 1);
  assert.ok(totals.requested >= totals.shipped && totals.shipped >= totals.converted, 'funnel is monotone');
  assert.ok(m.pipeline.requested >= 1 && m.pipeline.shipped >= 1);
});
