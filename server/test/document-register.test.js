// Task 4 — the register and the assets vault. Browsing, filtering, and the
// rules the row actions rest on: a reissue keeps the number, a void needs a
// reason and never deletes, an uploaded file is a register row like any other.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-register-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app');

let base, server, manager, admin, staff;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64');

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  const call = async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  call.cookie = cookie;
  return call;
}

let invoiceId, invoiceNumber, customerId, customerName;

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  manager = await login('shane');
  admin = await login('donald');
  staff = await login('andrew');

  // A real invoice to hang a document off.
  const customers = await manager('GET', '/customers');
  const minerals = await manager('GET', '/minerals');
  const warehouses = await manager('GET', '/warehouses');
  customerId = customers.body[0].id;
  customerName = customers.body[0].name;
  const order = await manager('POST', '/orders', {
    customer_id: customerId, warehouse_id: warehouses.body[0].id, order_date: '2026-09-02',
    items: [{ mineral_id: minerals.body[0].id, quantity: 2, unit_price: 100 }],
  });
  await manager('POST', `/orders/${order.body.id}/confirm`);
  const made = await manager('POST', `/orders/${order.body.id}/invoice`, { issue_date: '2026-09-02', due_date: '2026-10-02' });
  invoiceId = made.body.invoice_id;
  invoiceNumber = (await manager('GET', `/invoices/${invoiceId}`)).body.invoice_number;
});

test.after(() => {
  server.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

// ---- the register says who each document is for -----------------------------

test('a document linked to an invoice resolves its customer and source', async () => {
  const created = await manager('POST', '/documents', {
    doc_type: 'invoice', title: `Invoice ${invoiceNumber}`,
    linked_type: 'invoice', linked_id: invoiceId, amount: 200,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  await manager('POST', `/documents/${created.body.id}/issue`, { file_base64: PDF, file_format: 'pdf' });

  const list = await manager('GET', '/documents');
  const row = list.body.find((d) => d.id === created.body.id);
  assert.equal(row.customer, customerName, 'the register labels the row with the customer');
  assert.equal(row.customer_id, customerId);
  assert.equal(row.source, invoiceNumber, 'and points back at the record it came from');
  assert.equal(row.doc_number, invoiceNumber);
  global.invoiceDocId = created.body.id;
});

test('a document linked to nothing still lists, with no customer', async () => {
  const r = await manager('POST', '/documents', { doc_type: 'letter', title: 'Unlinked memo' });
  const list = await manager('GET', '/documents');
  const row = list.body.find((d) => d.id === r.body.id);
  assert.equal(row.customer, null);
  assert.equal(row.source, null);
});

// ---- filters ----------------------------------------------------------------

test('filter by type, status and customer', async () => {
  const byType = await manager('GET', '/documents?type=invoice');
  assert.ok(byType.body.length >= 1);
  assert.ok(byType.body.every((d) => d.doc_type === 'invoice'));

  const byStatus = await manager('GET', '/documents?status=issued');
  assert.ok(byStatus.body.every((d) => d.status === 'issued'));

  const byCustomer = await manager('GET', `/documents?customer_id=${customerId}`);
  assert.ok(byCustomer.body.length >= 1);
  assert.ok(byCustomer.body.every((d) => d.customer_id === customerId));

  const otherCustomer = await manager('GET', '/documents?customer_id=999999');
  assert.equal(otherCustomer.body.length, 0);
});

test('filter by date range, on the issue date where there is one', async () => {
  const wide = await manager('GET', '/documents?from=2000-01-01&to=2999-12-31');
  assert.ok(wide.body.length >= 2);
  const none = await manager('GET', '/documents?from=1999-01-01&to=1999-12-31');
  assert.equal(none.body.length, 0);
});

test('search matches number, title and customer', async () => {
  assert.ok((await manager(`GET`, `/documents?q=${encodeURIComponent(invoiceNumber)}`)).body.length >= 1);
  assert.ok((await manager('GET', '/documents?q=Unlinked')).body.length >= 1);
  assert.ok((await manager(`GET`, `/documents?q=${encodeURIComponent(customerName.slice(0, 4))}`)).body.length >= 1);
  assert.equal((await manager('GET', '/documents?q=zzzznothing')).body.length, 0);
});

test('filters combine rather than replace each other', async () => {
  const r = await manager('GET', `/documents?type=invoice&status=issued&customer_id=${customerId}`);
  assert.ok(r.body.length >= 1);
  assert.ok(r.body.every((d) => d.doc_type === 'invoice' && d.status === 'issued' && d.customer_id === customerId));
});

// ---- the assets vault -------------------------------------------------------

test('a file this system did not generate can be filed in the same register', async () => {
  const r = await manager('POST', '/documents/upload', {
    title: 'OMRI listing 2026', file_base64: PDF, file_format: 'pdf',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.doc_type, 'uploaded');
  assert.equal(r.body.status, 'issued', 'it is in the vault, not awaiting anything');
  assert.equal(r.body.doc_number, null, 'the register does not number what it did not produce');
  assert.ok(r.body.file_size > 0);
  assert.ok(r.body.issued_at);
  global.uploadId = r.body.id;
});

test('an uploaded file comes back down as the bytes that went up', async () => {
  const res = await fetch(`${base}/api/documents/${global.uploadId}/file?download=1`, {
    headers: { Cookie: manager.cookie },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  const got = Buffer.from(await res.arrayBuffer());
  assert.ok(got.equals(Buffer.from(PDF, 'base64')));
});

test('an uploaded file can be attached to the record it supports', async () => {
  const r = await manager('POST', '/documents/upload', {
    title: 'Signed offtake contract', file_base64: PDF, file_format: 'pdf',
    linked_type: 'customer', linked_id: customerId,
  });
  const list = await manager('GET', `/documents?customer_id=${customerId}&type=uploaded`);
  const row = list.body.find((d) => d.id === r.body.id);
  assert.equal(row.customer, customerName, 'it shows up under that customer');
});

test('an upload without a title is refused — it would be unfindable', async () => {
  const r = await manager('POST', '/documents/upload', { file_base64: PDF, file_format: 'pdf' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /title is required/);
});

test('rubbish uploads are refused', async () => {
  assert.equal((await manager('POST', '/documents/upload', { title: 'x', file_base64: '', file_format: 'pdf' })).status, 400);
  assert.equal((await manager('POST', '/documents/upload', { title: 'x', file_base64: PDF, file_format: 'exe' })).status, 400);
});

// ---- row actions ------------------------------------------------------------

test('a reissue keeps the number and adds a revision', async () => {
  const before = await manager('GET', `/documents/${global.invoiceDocId}`);
  const r = await manager('POST', `/documents/${global.invoiceDocId}/revise`, {
    file_base64: PDF, file_format: 'pdf', note: 'Corrected freight line',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.doc_number, before.body.doc_number, 'the number a customer has does not change');
  assert.equal(r.body.revisions.length, 1);
  assert.equal(r.body.revisions[0].revision_no, 2);
  assert.equal(r.body.revisions[0].note, 'Corrected freight line');

  const list = await manager('GET', '/documents');
  assert.equal(list.body.find((d) => d.id === global.invoiceDocId).revision_count, 1);
});

test('a void needs a reason, records who did it, and keeps the row', async () => {
  assert.equal((await manager('POST', `/documents/${global.uploadId}/void`, {})).status, 400);

  const r = await manager('POST', `/documents/${global.uploadId}/void`, { reason: 'Superseded by the 2027 listing' });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'void');
  assert.equal(r.body.void_reason, 'Superseded by the 2027 listing');
  assert.ok(r.body.voided_by_name);

  const still = await manager('GET', `/documents/${global.uploadId}`);
  assert.equal(still.status, 200, 'the register is the audit trail — nothing is deleted');
  const list = await manager('GET', '/documents?status=void');
  assert.ok(list.body.some((d) => d.id === global.uploadId), 'and it is still browsable');
});

test('a voided document cannot be reissued', async () => {
  const r = await manager('POST', `/documents/${global.uploadId}/revise`, { file_base64: PDF, file_format: 'pdf' });
  assert.equal(r.status, 409);
});

test('there is no delete — the register only ever gains rows', async () => {
  const res = await fetch(`${base}/api/documents/${global.uploadId}`, {
    method: 'DELETE', headers: { Cookie: admin.cookie },
  });
  assert.ok(res.status === 404 || res.status === 405, `expected no delete route, got ${res.status}`);
  assert.equal((await manager('GET', `/documents/${global.uploadId}`)).status, 200);
});

// ---- permissions ------------------------------------------------------------

test('staff can browse and upload, but not void or reissue', async () => {
  assert.equal((await staff('GET', '/documents')).status, 200);
  const up = await staff('POST', '/documents/upload', { title: 'Staff upload', file_base64: PDF, file_format: 'pdf' });
  assert.equal(up.status, 200, 'anyone may file a document in the vault');

  assert.equal((await staff('POST', `/documents/${up.body.id}/void`, { reason: 'x' })).status, 403);
  assert.equal((await staff('POST', `/documents/${up.body.id}/revise`, { file_base64: PDF, file_format: 'pdf' })).status, 403);
});
