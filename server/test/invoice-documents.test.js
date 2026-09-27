// Task 3 — invoice generation end to end. Boots the real app against a scratch
// database and drives the whole flow over HTTP: raise an invoice in Sales,
// map it to InvoiceData, register the document, take it through the approval
// tier matrix, issue it, download it, reissue it, void it.
//   npm test   (from server/)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = path.join(os.tmpdir(), `aragocor-invdoc-test-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(DB_PATH + suffix, { force: true });
process.env.DB_PATH = DB_PATH;

const { app } = require('../src/app');

let base, server;
let manager, admin, staff;
let invoiceId, invoiceNumber, invoiceTotal, invoiceDates;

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

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  assert.equal(res.status, 200, `login as ${username}`);
  const cookie = String(res.headers.get('set-cookie')).split(';')[0];
  return async (method, urlPath, body) => {
    const r = await fetch(`${base}/api${urlPath}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
}

// A stand-in for what @react-pdf/renderer hands back in the browser: real PDF
// bytes, small. The server stores what it is given; it does not render.
const FAKE_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
).toString('base64');

test('raise an invoice in Sales — it gets its number there', async () => {
  const customers = await manager('GET', '/customers');
  const minerals = await manager('GET', '/minerals');
  const warehouses = await manager('GET', '/warehouses');
  const customerId = customers.body[0].id;

  // Pick by code, not by list order: one sold by the tonne, one by the bag, so
  // the unit mapping is exercised both ways.
  const bulk = minerals.body.find((m) => m.code === 'ARG-B');
  const bags = minerals.body.find((m) => m.code === 'ARG-50');
  assert.ok(bulk && bags, 'demo catalogue has a bulk grade and a bagged grade');

  const order = await manager('POST', '/orders', {
    customer_id: customerId,
    warehouse_id: warehouses.body[0].id,
    order_date: '2026-09-02',
    items: [
      { mineral_id: bulk.id, quantity: 12, unit_price: 250 },
      { mineral_id: bags.id, quantity: 40, unit_price: 7.5 },
    ],
  });
  assert.equal(order.status, 201);
  await manager('POST', `/orders/${order.body.id}/confirm`);
  // An invoice raised from an order is issued today; how long it runs is the
  // only thing the route takes.
  const made = await manager('POST', `/orders/${order.body.id}/invoice`, { due_days: 30 });
  assert.equal(made.status, 201, JSON.stringify(made.body));

  invoiceId = made.body.invoice_id;
  const inv = await manager('GET', `/invoices/${invoiceId}`);
  invoiceNumber = inv.body.invoice_number;
  invoiceTotal = inv.body.total;
  invoiceDates = { issue: inv.body.issue_date, due: inv.body.due_date };
  assert.match(invoiceNumber, /^INV-\d{4}-\d{4}$/);
  assert.equal(invoiceNumber.slice(4, 8), invoiceDates.issue.slice(0, 4), 'numbered in the year it was issued');
  assert.equal(invoiceTotal, 3300); // 12 x 250 + 40 x 7.50
});

test('the Sales record maps into the shape Invoice.tsx expects', async () => {
  const r = await manager('GET', `/documents/invoice-data/${invoiceId}`);
  assert.equal(r.status, 200);
  const d = r.body;

  assert.equal(d.docNumber, invoiceNumber, 'the document carries the invoice its own number');
  assert.equal(d.issueDate, invoiceDates.issue, 'the dates are the invoice’s own');
  assert.equal(d.dueDate, invoiceDates.due);
  assert.equal(d.terms, 'Net 30', 'terms derive from the dates rather than being invented');
  assert.equal(d.currency, 'USD');
  assert.ok(d.customer.name);
  assert.equal(d.lines.length, 2);

  const bulkLine = d.lines.find((l) => l.grade === 'ARG-B');
  assert.equal(bulkLine.quantity, 12);
  assert.equal(bulkLine.unitPrice, 250);
  assert.equal(bulkLine.amount, 3000, 'the line total is computed, not trusted from the client');
  assert.equal(bulkLine.unit, 'tons', "the catalogue's 't' reads as tons on the page");

  const bagLine = d.lines.find((l) => l.grade === 'ARG-50');
  assert.equal(bagLine.unit, 'bag', 'a non-tonnage unit passes through unchanged');
  assert.equal(bagLine.amount, 300);

  assert.equal(d.subtotal, 3300);
  assert.equal(d.total, 3300);
  // Spec §9 item 5 — remittance details are not approved yet, so none are invented.
  assert.deepEqual(d.remittance, []);
  assert.equal(d.brandVersion, 1);
});

test('a document is registered as a draft and takes no number yet', async () => {
  const r = await manager('POST', '/documents', {
    doc_type: 'invoice', title: `Invoice ${invoiceNumber}`,
    linked_type: 'invoice', linked_id: invoiceId,
    amount: invoiceTotal, site_code: 'CA-STK-01',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'draft');
  assert.equal(r.body.doc_number, null, 'no number is burned at draft');
  assert.equal(r.body.brand_version, 1, 'the brand version is pinned at generation');
  global.docId = r.body.id;
});

test('the approval tier comes from the expense matrix, on the invoice total', async () => {
  const r = await manager('GET', `/documents/${global.docId}`);
  // $3,000 sits in the two-approver band of policy §4.
  assert.equal(r.body.requirement.count, 2);
  assert.equal(r.body.requirement.minAdmin, 0);
  assert.equal(r.body.satisfied, false);
});

test('it cannot be issued before the tier is satisfied', async () => {
  const r = await manager('POST', `/documents/${global.docId}/issue`, {
    file_base64: FAKE_PDF, file_format: 'pdf',
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /needs 2 approvals/);
});

test('the creator cannot approve their own document', async () => {
  await manager('POST', `/documents/${global.docId}/submit`);
  const r = await manager('POST', `/documents/${global.docId}/approve`);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /cannot approve a document you created/);
});

test('a rejection needs an explanation, and returns the document to draft', async () => {
  const bare = await admin('POST', `/documents/${global.docId}/reject`, {});
  assert.equal(bare.status, 400);

  const rejected = await admin('POST', `/documents/${global.docId}/reject`, { comment: 'Freight line looks wrong' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.status, 'draft', 'it goes back to the creator rather than dying');
  assert.equal(rejected.body.approvals.length, 1, 'the vote stays in the history');
});

test('two approvals issue it, and it carries the invoice number', async () => {
  // Fresh document: the rejection above is part of the first one's history.
  const created = await manager('POST', '/documents', {
    doc_type: 'invoice', title: `Invoice ${invoiceNumber}`,
    linked_type: 'invoice', linked_id: invoiceId, amount: invoiceTotal,
  });
  const id = created.body.id;
  await manager('POST', `/documents/${id}/submit`);

  const first = await admin('POST', `/documents/${id}/approve`);
  assert.equal(first.body.approvedCount, 1);
  assert.equal(first.body.satisfied, false);

  const nick = await login('nick');
  const second = await nick('POST', `/documents/${id}/approve`);
  assert.equal(second.body.satisfied, true, 'two approvers satisfy the $3,000 tier');

  const issued = await manager('POST', `/documents/${id}/issue`, { file_base64: FAKE_PDF, file_format: 'pdf' });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.body.status, 'issued');
  assert.equal(issued.body.doc_number, invoiceNumber,
    'the document reuses the invoice number rather than minting a second one');
  assert.ok(issued.body.issued_at);
  assert.ok(issued.body.file_size > 0);
  global.issuedId = id;
});

test('the register never mints a second INV number for the same invoice', async () => {
  const list = await manager('GET', '/documents?type=invoice&status=issued');
  const numbers = list.body.map((d) => d.doc_number);
  assert.ok(numbers.includes(invoiceNumber));
  assert.equal(new Set(numbers).size, numbers.length, 'no duplicate numbers in the register');

  // The invoice sequence must not have advanced — nothing was allocated.
  const invoices = await manager('GET', '/invoices');
  const stillOne = invoices.body.filter((i) => i.invoice_number === invoiceNumber);
  assert.equal(stillOne.length, 1);
});

test('the stored file comes back down', async () => {
  const r = await fetch(`${base}/api/documents/${global.issuedId}/file?download=1`, {
    headers: { Cookie: (await rawCookie('shane')) },
  });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), new RegExp(`attachment; filename="${invoiceNumber}\\.pdf"`));
  const body = Buffer.from(await r.arrayBuffer());
  assert.equal(body.toString('utf8', 0, 8), '%PDF-1.4', 'the bytes stored are the bytes served');
});

async function rawCookie(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: `${username}123` }),
  });
  return String(res.headers.get('set-cookie')).split(';')[0];
}

test('a reissue keeps the original number and records a revision', async () => {
  const r = await manager('POST', `/documents/${global.issuedId}/revise`, {
    file_base64: FAKE_PDF, file_format: 'pdf', note: 'Corrected the freight line',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.doc_number, invoiceNumber, 'the number a customer already has does not change');
  assert.equal(r.body.revisions.length, 1);
  assert.equal(r.body.revisions[0].revision_no, 2);
  assert.equal(r.body.revisions[0].note, 'Corrected the freight line');
});

test('voiding requires a reason, and never deletes', async () => {
  const bare = await manager('POST', `/documents/${global.issuedId}/void`, {});
  assert.equal(bare.status, 400);

  const voided = await manager('POST', `/documents/${global.issuedId}/void`, { reason: 'Superseded by a corrected invoice' });
  assert.equal(voided.status, 200);
  assert.equal(voided.body.status, 'void');
  assert.equal(voided.body.void_reason, 'Superseded by a corrected invoice');
  assert.ok(voided.body.voided_by_name, 'the register records who voided it');

  const still = await manager('GET', `/documents/${global.issuedId}`);
  assert.equal(still.status, 200, 'the row survives — the register is the audit trail');
  assert.equal(still.body.doc_number, invoiceNumber);
});

test('the approval tier follows the invoice, whatever amount the request claims', async () => {
  // $3,300 is the two-approver tier. Claiming $1 must not dodge it, and
  // claiming $45,000 must not inflate it: the figure is read from Sales.
  for (const claimed of [1, 45000]) {
    const d = await manager('POST', '/documents', {
      doc_type: 'invoice', title: 'Claimed', linked_type: 'invoice', linked_id: invoiceId, amount: claimed,
    });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    assert.equal(d.body.amount, invoiceTotal, 'the amount is the invoice total');
    assert.equal(d.body.requirement.count, 2, `claimed $${claimed}`);
    assert.equal(d.body.requirement.minAdmin, 0);
  }
});

test('an invoice document must be linked to a real invoice', async () => {
  const orphan = await manager('POST', '/documents', { doc_type: 'invoice', title: 'Unlinked', amount: 100 });
  assert.equal(orphan.status, 400);
  assert.match(orphan.body.error, /must be linked to the invoice it renders/);
  const ghost = await manager('POST', '/documents', {
    doc_type: 'invoice', title: 'Ghost', linked_type: 'invoice', linked_id: 999999,
  });
  assert.equal(ghost.status, 400);
  assert.match(ghost.body.error, /does not exist/);
});

// One line, $200: under the $500 tier, so it issues without approvals.
const smallQuote = {
  customer: { name: 'GEO' }, currency: 'USD',
  lines: [{ description: 'Sample pallet', quantity: 1, unitPrice: 200, amount: 200 }],
  subtotal: 200, total: 200,
};

test('a quote is priced from its own lines, not from the amount it is sent', async () => {
  const big = await manager('POST', '/documents', {
    doc_type: 'quote', title: 'Big quotation', amount: 0,
    payload: { ...smallQuote, lines: [{ description: 'Bulk', quantity: 1000, unitPrice: 250, amount: 0 }], total: 0 },
  });
  assert.equal(big.status, 200, JSON.stringify(big.body));
  assert.equal(big.body.amount, 250000);
  assert.equal(big.body.payload.total, 250000, 'the stored quotation shows the total it is approved for');
  assert.equal(big.body.payload.lines[0].amount, 250000);
  assert.equal(big.body.requirement.count, 3, 'over $10,000: three approvers');
  assert.equal(big.body.requirement.minAdmin, 2);
  const empty = await manager('POST', '/documents', { doc_type: 'quote', title: 'No lines', amount: 50 });
  assert.equal(empty.status, 400);
  assert.match(empty.body.error, /at least one priced line/);
  const negative = await manager('POST', '/documents', {
    doc_type: 'quote', title: 'Negative', payload: { ...smallQuote, lines: [{ description: 'x', quantity: 1, unitPrice: -5000 }] },
  });
  assert.equal(negative.status, 400);
});

test('a quote gets its number before its file is made, and keeps it', async () => {
  const q = await manager('POST', '/documents', { doc_type: 'quote', title: 'Quotation for GEO', payload: smallQuote });
  assert.equal(q.status, 200, JSON.stringify(q.body));
  assert.equal(q.body.requirement.count, 0);
  const numbered = await manager('POST', `/documents/${q.body.id}/number`);
  assert.equal(numbered.status, 200, JSON.stringify(numbered.body));
  assert.match(numbered.body.doc_number, /^QTE-\d{4}-0001$/);
  assert.equal(numbered.body.status, 'draft', 'reserving a number does not issue');
  const again = await manager('POST', `/documents/${q.body.id}/number`);
  assert.equal(again.body.doc_number, numbered.body.doc_number, 'asking again burns nothing');
  const issued = await manager('POST', `/documents/${q.body.id}/issue`, { file_base64: FAKE_PDF, file_format: 'pdf' });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.body.doc_number, numbered.body.doc_number, 'the file carries the number it was issued under');
  const next = await manager('POST', '/documents', { doc_type: 'quote', title: 'Next quotation', payload: smallQuote });
  const nextIssued = await manager('POST', `/documents/${next.body.id}/issue`, { file_base64: FAKE_PDF, file_format: 'pdf' });
  assert.match(nextIssued.body.doc_number, /^QTE-\d{4}-0002$/, 'issuing without reserving still numbers it');
});

test('issuing is a manager step — staff draft and submit, a manager issues', async () => {
  const q = await staff('POST', '/documents', { doc_type: 'quote', title: 'Staff quotation', payload: smallQuote });
  assert.equal(q.status, 200, 'staff may draft');
  assert.equal((await staff('POST', `/documents/${q.body.id}/number`)).status, 403);
  assert.equal((await staff('POST', `/documents/${q.body.id}/issue`, { file_base64: FAKE_PDF, file_format: 'pdf' })).status, 403);
  assert.equal((await manager('POST', `/documents/${q.body.id}/issue`, { file_base64: FAKE_PDF, file_format: 'pdf' })).status, 200);
});

test('a document still waiting on approvals cannot reserve a number', async () => {
  const d = await manager('POST', '/documents', {
    doc_type: 'invoice', title: `Invoice ${invoiceNumber} again`, linked_type: 'invoice', linked_id: invoiceId,
  });
  const r = await manager('POST', `/documents/${d.body.id}/number`);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /needs 2 approvals/);
});

test('rubbish uploads are refused', async () => {
  const d = await manager('POST', '/documents', { doc_type: 'letter', title: 'Memo' });
  const empty = await manager('POST', `/documents/${d.body.id}/issue`, { file_base64: '', file_format: 'pdf' });
  assert.equal(empty.status, 400);
  const wrongFormat = await manager('POST', `/documents/${d.body.id}/issue`, { file_base64: FAKE_PDF, file_format: 'exe' });
  assert.equal(wrongFormat.status, 400);
});

test('staff may draft, but not approve', async () => {
  const drafted = await staff('POST', '/documents', { doc_type: 'letter', title: 'Staff memo' });
  assert.equal(drafted.status, 200, 'drafting is open to everyone (spec §7)');
  const tryApprove = await staff('POST', `/documents/${global.docId}/approve`);
  assert.equal(tryApprove.status, 403);
});
