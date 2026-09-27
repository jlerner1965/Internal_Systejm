// Task 5 — quotes and the convert-to-invoice path.
//
// A quote is only a document: it commits to nothing, moves no stock and takes
// no payment, so its line items live on the document itself. Accepting one is
// what makes it real — an actual invoice, with its own Sales number.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-quote-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app');
const { get, all, run } = require('../src/db');

let base, server, manager, admin, nick, staff;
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

let customerId, customerName, mineralId;
// The scratch database carries the demo seed, so ledger assertions are made
// against the state before the quote work rather than against zero.
let invoicesBefore, ordersBefore;

const payloadFor = (overrides = {}) => ({
  customerId,
  customer: { name: customerName, address: ['1 Harbour Way', 'San Diego, CA'] },
  docNumber: null,
  issueDate: '2026-09-02',
  validUntil: '2026-10-02',
  terms: 'Net 30 from invoice date',
  lines: [
    { description: 'Oolitic aragonite — bulk', grade: 'ARG-B', mineralId, quantity: 500, unit: 'tons', unitPrice: 232, amount: 116000 },
    { description: 'Oolitic aragonite — fines', grade: 'ARG-F', mineralId: null, quantity: 120, unit: 'tons', unitPrice: 185, amount: 22200 },
  ],
  subtotal: 138200, total: 138200, currency: 'USD',
  ...overrides,
});

async function issuedQuote(call = manager, payload = payloadFor()) {
  const created = await call('POST', '/documents', {
    doc_type: 'quote', title: `Quotation for ${customerName}`,
    linked_type: 'customer', linked_id: customerId,
    amount: payload.total, site_code: 'CA-STK-01', payload,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  // $138,200 is the capital tier: three approvals, two of them executives.
  await call('POST', `/documents/${id}/submit`);
  for (const who of [admin, nick, await login('amit')]) {
    await who('POST', `/documents/${id}/approve`, {});
  }
  const issued = await call('POST', `/documents/${id}/issue`, { file_base64: PDF, file_format: 'pdf' });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  return issued.body;
}

test.before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  manager = await login('shane');
  admin = await login('donald');
  nick = await login('nick');
  staff = await login('andrew');
  const customers = await manager('GET', '/customers');
  customerId = customers.body[0].id;
  customerName = customers.body[0].name;
  mineralId = (await manager('GET', '/minerals')).body[0].id;
  invoicesBefore = get('SELECT COUNT(*) AS c FROM invoices').c;
  ordersBefore = get('SELECT COUNT(*) AS c FROM orders').c;
});

test.after(() => {
  server.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
});

// ---- the quote itself -------------------------------------------------------

test('a quote keeps its line items on the document, not in Sales', async () => {
  const q = await manager('POST', '/documents', {
    doc_type: 'quote', title: 'Quotation', linked_type: 'customer', linked_id: customerId,
    amount: 138200, payload: payloadFor(),
  });
  assert.equal(q.status, 200);
  assert.equal(q.body.payload.lines.length, 2, 'the lines round-trip');
  assert.equal(q.body.payload.validUntil, '2026-10-02');
  // Drafting a quote must not touch the Sales ledger. The scratch database is
  // seeded with demo data, so compare against the count taken before.
  assert.equal(get('SELECT COUNT(*) AS c FROM invoices').c, invoicesBefore, 'no invoice was raised');
  assert.equal(get('SELECT COUNT(*) AS c FROM orders').c, ordersBefore, 'no order was raised');
});

test('a quote allocates a QTE number from the register, not from Sales', async () => {
  const issued = await issuedQuote();
  assert.match(issued.doc_number, /^QTE-\d{4}-\d{4}$/);
  assert.equal(get('SELECT COUNT(*) AS c FROM invoices').c, invoicesBefore, 'issuing a quote still bills nobody');
  global.quoteId = issued.id;
  global.quoteNumber = issued.doc_number;
});

// ---- conversion -------------------------------------------------------------

test('converting an accepted quote creates a real invoice with a Sales number', async () => {
  const r = await manager('POST', `/documents/${global.quoteId}/convert`, {
    issue_date: '2026-09-10', due_date: '2026-10-10',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.invoice_number, /^INV-2026-\d{4}$/);

  const inv = await manager('GET', `/invoices/${r.body.invoice_id}`);
  assert.equal(inv.body.customer, customerName);
  assert.equal(inv.body.issue_date, '2026-09-10');
  assert.equal(inv.body.due_date, '2026-10-10');
  assert.equal(inv.body.total, 138200, 'the money carries across');
  assert.equal(inv.body.items.length, 2, 'and so do the lines');
  assert.equal(inv.body.items[0].quantity, 500);
  assert.equal(inv.body.items[0].unit_price, 232);
  assert.equal(inv.body.items[0].mineral_id, mineralId, 'the catalogue link survives where there was one');
  assert.match(inv.body.notes, new RegExp(global.quoteNumber), 'the invoice says where it came from');
  global.convertedInvoiceId = r.body.invoice_id;
  global.invoiceDocId = r.body.document.id;
});

test('conversion drafts the invoice document, linked back to the quote', async () => {
  const doc = await manager('GET', `/documents/${global.invoiceDocId}`);
  assert.equal(doc.body.doc_type, 'invoice');
  assert.equal(doc.body.status, 'draft', 'it goes through the ordinary approve-and-issue path');
  assert.equal(doc.body.doc_number, null, 'and takes no number until issued');
  assert.equal(doc.body.source_document_id, global.quoteId);
  assert.equal(doc.body.linked_id, global.convertedInvoiceId);
});

test('the register shows the link in both directions', async () => {
  const list = await manager('GET', '/documents');
  const quoteRow = list.body.find((d) => d.id === global.quoteId);
  const invRow = list.body.find((d) => d.id === global.invoiceDocId);
  assert.equal(invRow.source_document_number, global.quoteNumber, 'the invoice points back at the quote');
  const invNumber = get('SELECT invoice_number FROM invoices WHERE id = ?', global.convertedInvoiceId).invoice_number;
  assert.equal(quoteRow.converted_to_number, invNumber, 'the quote points at its invoice from the moment of conversion');
  assert.equal(quoteRow.status, 'issued', 'the quote is untouched — it was sent to a customer');
});

test('the converted invoice issues on its own number, as any invoice does', async () => {
  await manager('POST', `/documents/${global.invoiceDocId}/submit`);
  for (const who of [admin, nick, await login('amit')]) {
    await who('POST', `/documents/${global.invoiceDocId}/approve`, {});
  }
  const issued = await manager('POST', `/documents/${global.invoiceDocId}/issue`, { file_base64: PDF, file_format: 'pdf' });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const invNumber = get('SELECT invoice_number FROM invoices WHERE id = ?', global.convertedInvoiceId).invoice_number;
  assert.equal(issued.body.doc_number, invNumber, 'the invoice document carries the invoice number');

  const list = await manager('GET', '/documents');
  assert.equal(list.body.find((d) => d.id === global.quoteId).converted_to_number, invNumber);
});

test('a quote cannot be converted twice', async () => {
  const r = await manager('POST', `/documents/${global.quoteId}/convert`, {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /already been converted/);
});

test('a draft quote cannot be converted — a customer cannot accept a draft', async () => {
  const draft = await manager('POST', '/documents', {
    doc_type: 'quote', title: 'Draft quotation', linked_type: 'customer', linked_id: customerId,
    amount: 100, payload: payloadFor(),
  });
  const r = await manager('POST', `/documents/${draft.body.id}/convert`, {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Only an issued quote/);
});

test('only a quote can be converted', async () => {
  const letter = await manager('POST', '/documents', { doc_type: 'letter', title: 'Memo' });
  await manager('POST', `/documents/${letter.body.id}/issue`, { file_base64: PDF, file_format: 'pdf' });
  const r = await manager('POST', `/documents/${letter.body.id}/convert`, {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Only a quote/);
});

test('a quote with no lines cannot be registered, and an old one cannot be converted', async () => {
  const refused = await manager('POST', '/documents', {
    doc_type: 'quote', title: 'Empty quotation', linked_type: 'customer', linked_id: customerId,
    payload: payloadFor({ lines: [], subtotal: 0, total: 0 }),
  });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /at least one priced line/);
  // One stored before quotes were priced on the server still meets the guard.
  const legacy = run(
    `INSERT INTO documents (doc_type, title, linked_type, linked_id, payload_json, brand_version, status, doc_number, created_by)
     VALUES ('quote', 'Legacy empty quotation', 'customer', ?, ?, 1, 'issued', 'QTE-2026-9999', 1)`,
    customerId, JSON.stringify(payloadFor({ lines: [], subtotal: 0, total: 0 }))
  );
  const r = await manager('POST', `/documents/${Number(legacy.lastInsertRowid)}/convert`, {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /no line items/);
});

test('a quote whose customer has gone cannot be converted', async () => {
  const orphan = await issuedQuote(manager, payloadFor({ customerId: 999999 }));
  const r = await manager('POST', `/documents/${orphan.id}/convert`, {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /customer that still exists/);
});

test('a failed conversion leaves no half-made invoice behind', async () => {
  const before = get('SELECT COUNT(*) AS c FROM invoices').c;
  const orphan = await issuedQuote(manager, payloadFor({ customerId: 999999 }));
  await manager('POST', `/documents/${orphan.id}/convert`, {});
  assert.equal(get('SELECT COUNT(*) AS c FROM invoices').c, before, 'the ledger is untouched');
});

test('converting is a manager action', async () => {
  const q = await issuedQuote();
  assert.equal((await staff('POST', `/documents/${q.id}/convert`, {})).status, 403);
});

test('withdrawing a conversion frees the quote to be converted again', async () => {
  const q = await issuedQuote();
  const first = await manager('POST', `/documents/${q.id}/convert`, {});
  assert.equal(first.status, 200);
  const docId = first.body.document.id;

  // Take the invoice document all the way to issued, then withdraw it — the
  // conversion was raised against the wrong entity and has to be redone.
  await manager('POST', `/documents/${docId}/submit`);
  for (const who of [admin, nick, await login('amit')]) await who('POST', `/documents/${docId}/approve`, {});
  assert.equal((await manager('POST', `/documents/${docId}/issue`, { file_base64: PDF, file_format: 'pdf' })).status, 200);

  const blocked = await manager('POST', `/documents/${q.id}/convert`, {});
  assert.equal(blocked.status, 409, 'while the conversion stands, the quote is spent');

  const voided = await manager('POST', `/documents/${docId}/void`, { reason: 'Raised against the wrong entity' });
  assert.equal(voided.status, 200);
  assert.equal(voided.body.status, 'void');

  const second = await manager('POST', `/documents/${q.id}/convert`, {});
  assert.equal(second.status, 200, 'a withdrawn conversion does not lock the quote forever');
  assert.notEqual(second.body.invoice_id, first.body.invoice_id, 'and it raises a fresh invoice');
});
