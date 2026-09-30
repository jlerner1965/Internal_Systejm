import { Hono } from 'hono';
import { get, all } from '../db.js';
import { requireRole, ROLE_RANK } from '../auth.js';
import { badReq, isStr, readBody } from '../validate.js';
import * as docs from '../documents.js';
import TDS_FORMAT from '../../../server/src/tds-format.json' with { type: 'json' };
import { loadActiveBrand, loadBrandVersion } from '../brand.js';
import * as notify from '../notify.js';
import * as leads from '../leads.js';
import { round2 } from '../money.js';
import * as deletion from '../deletion.js';

const router = new Hono();

// Generated files come up from the browser as base64 — the client renders them
// (spec §6: no headless browser on Workers).
//
// The old 850 KB cap was a D1 row limit, and it is gone now the bytes go to
// object storage. What remains is the transport: base64 in a JSON body, which
// inflates by a third and has to be held in memory at both ends. 25 MB covers a
// deck comfortably. A presigned upload straight to the bucket is the right
// answer above that, and the place to add it is here.
const MAX_BYTES = 25 * 1024 * 1024;

// What this system produces.
const GENERATED = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// What the vault will take on top of that: a lab COA or a signed contract
// arrives as often as a scan as it does a PDF, and Google Analytics and Google
// Ads export their reports as CSV.
const UPLOADED = {
  ...GENERATED,
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  csv: 'text/csv',
};

function decodeFile(b, formats = GENERATED) {
  const format = String(b.file_format || 'pdf').toLowerCase();
  if (!formats[format]) throw badReq(`Unsupported file format "${format}"`);
  let bin;
  try {
    bin = atob(String(b.file_base64 || ''));
  } catch {
    throw badReq('File data is not valid base64');
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (bytes.length < 1) throw badReq('The generated file is empty');
  if (bytes.length > MAX_BYTES) {
    throw badReq(`File is too large (${Math.round(bytes.length / 1048576)} MB — the limit is ${Math.round(MAX_BYTES / 1048576)} MB)`);
  }
  return {
    bytes, format, mime: formats[format],
    // What it was called when it arrived, which is not what it is called in the
    // bucket. Only an upload has one; a generated file is named from its
    // document number on the way out.
    filename: typeof b.filename === 'string' && b.filename.trim()
      ? b.filename.trim().split(/[\\/]/).pop().slice(0, 160)
      : undefined,
  };
}

/* ------------------------------------------------------ the register itself */

router.get('/', async (c) => c.json(await docs.listDocuments({
  doc_type: c.req.query('type'), status: c.req.query('status'),
  linked_type: c.req.query('linked_type'), linked_id: c.req.query('linked_id'),
  customer_id: c.req.query('customer_id'), q: c.req.query('q'),
  from: c.req.query('from'), to: c.req.query('to'),
})));

// The technical data sheet format (spec §5), served so the website resources
// library builds from the same definition this renderer uses.
router.get('/tds-format', (c) => c.json(TDS_FORMAT));

// The brand a document renders under: its pinned version once issued, the
// active one while it is still a draft.
router.get('/brand', async (c) => {
  const v = c.req.query('version');
  return c.json(v ? await loadBrandVersion(Number(v)) : await loadActiveBrand());
});

const termsFrom = (issue, due) => {
  const days = Math.round((Date.parse(due) - Date.parse(issue)) / 86400000);
  return Number.isFinite(days) && days > 0 ? `Net ${days}` : 'On receipt';
};

/**
 * Everything Invoice.tsx needs, shaped as its InvoiceData interface.
 * Server-side so the numbers on the PDF are the numbers in the database.
 */
router.get('/invoice-data/:invoiceId', async (c) => {
  const id = Number(c.req.param('invoiceId'));
  const inv = await get(
    `SELECT i.*, c.name AS customer_name, c.contact_name, c.address, c.country, c.email,
            o.order_number
       FROM invoices i
       JOIN customers c ON c.id = i.customer_id
       LEFT JOIN orders o ON o.id = i.order_id
      WHERE i.id = ?`, id
  );
  if (!inv) return c.json({ error: 'Invoice not found' }, 404);

  // Each line's amount is rounded in SQL, the same expression the ledger
  // totals (money.js LINE_TOTAL): what the PDF prints is what the invoice is
  // paid against.
  const items = await all(
    `SELECT ii.description, ii.quantity, ii.unit_price, ROUND(ii.quantity * ii.unit_price, 2) AS amount, m.code AS grade, m.unit
       FROM invoice_items ii LEFT JOIN minerals m ON m.id = ii.mineral_id
      WHERE ii.invoice_id = ? ORDER BY ii.id`, id
  );
  const brand = await loadActiveBrand();
  // Bulk product is priced per ton; which ton is a brand setting (units.js).
  const unit = brand.units;
  const lines = items.map((it) => ({
    description: it.description,
    grade: it.grade || undefined,
    quantity: it.quantity,
    unit: it.unit === 't' ? unit.label : (it.unit || 'units'),
    unitPrice: it.unit_price,
    amount: it.amount,
  }));
  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const pay = brand.payment;
  const billTo = String(inv.address || '').split('\n').map((l) => l.trim()).filter(Boolean);

  return c.json({
    invoiceId: inv.id,
    // The invoice's own number — the register does not mint a second
    // identifier for the same invoice.
    docNumber: inv.invoice_number,
    issueDate: inv.issue_date,
    dueDate: inv.due_date || '',
    terms: inv.due_date ? termsFrom(inv.issue_date, inv.due_date) : 'On receipt',
    // The customer's own reference (from the quote), never AragoCor's order number.
    poNumber: inv.customer_po || undefined,
    siteCode: inv.site_code || undefined,
    // The billing address is the whole block, country included (WP-10); the
    // company's free-text location prints only when there is none.
    customer: {
      name: inv.customer_name,
      attention: inv.contact_name || undefined,
      address: billTo,
      country: billTo.length ? undefined : inv.country || undefined,
    },
    lines,
    subtotal,
    total: subtotal,
    currency: 'USD',
    taxNote: pay.taxNote || undefined,
    // "How to pay", from Settings → Brand. Empty fields print as placeholders
    // in a preview, and the server refuses to issue until they are filled in.
    payment: {
      bank: pay.bank, routing: pay.routing, account: pay.account,
      chequePayableTo: pay.chequePayee || undefined,
      remitTo: pay.remitTo ? pay.remitTo.split('\n').map((l) => l.trim()).filter(Boolean) : undefined,
    },
    // Anything more finance wants under it: the invoice footer on Settings → Brand.
    remittance: pay.invoiceFooter ? [pay.invoiceFooter] : [],
    unitNote: lines.some((l) => l.unit === unit.label) ? unit.note : undefined,
    notes: inv.notes || undefined,
    status: inv.status,
    brandVersion: brand.version,
  });
});

router.get('/:id', async (c) => c.json(await docs.getDocument(Number(c.req.param('id')))));

// Every version held for a document, newest first — the vault's history.
router.get('/:id/files', async (c) => c.json(await docs.listFiles(Number(c.req.param('id')))));

// Sending an issued document to the customer (documents.js emailDocument):
// a manager's, like issuing — nobody else sends from the company's address.
router.get('/:id/email', requireRole('manager'), async (c) => c.json(await docs.emailContext(Number(c.req.param('id')), c.get('user'))));
router.post('/:id/email', requireRole('manager'), async (c) => c.json(await docs.emailDocument(Number(c.req.param('id')), (await readBody(c)) || {}, c.get('user'))));

// The current file, or ?version=N for an earlier one. A superseded version
// keeps its own object, so an old link still returns what it always did.
router.get('/:id/file', async (c) => {
  const id = Number(c.req.param('id'));
  const doc = await get('SELECT doc_number, file_key, file_format, title FROM documents WHERE id = ?', id);
  if (!doc) return c.json({ error: 'Document not found' }, 404);

  const version = c.req.query('version');
  const file = version ? await docs.readVersion(id, version)
    : (doc.file_key ? await docs.readFile(doc.file_key) : null);
  if (!file) {
    return c.json({
      error: version
        ? `No version ${version} is held for this document`
        : 'No file has been stored for this document',
    }, 404);
  }

  // Uploaded files keep the name they arrived with; generated ones are named
  // from the document number, which is what a recipient will look for.
  const generated = `${doc.doc_number || doc.title.replace(/[^\w.-]+/g, '-')}.${doc.file_format || 'pdf'}`;
  const name = file.filename && !/^\d+-v\d+\./.test(file.filename) ? file.filename : generated;
  // R2 hands back a stream; it goes straight out rather than through memory.
  return new Response(file.body, {
    headers: {
      'Content-Type': file.mime,
      'Content-Disposition': `${c.req.query('download') ? 'attachment' : 'inline'}; filename="${String(name).replace(/"/g, '')}"`,
      'Cache-Control': 'private, max-age=300',
    },
  });
});

/* ----------------------------------------------------------------- lifecycle */

// Drafting is open to everyone (spec §7); issuing is what the tier matrix gates.
router.post('/', async (c) => c.json(await docs.createDocument(await readBody(c), c.get('user').id)));

// The assets vault: a file this system did not generate, filed in the same
// register so there is one place to look for any AragoCor document.
router.post('/upload', async (c) => {
  const b = await readBody(c);
  const user = c.get('user');
  // Anyone files paperwork; a file filed against an invoice is a manager's,
  // so nobody else can put a look-alike beside the real invoice (WP-2).
  if (String(b?.linked_type ?? '') === 'invoice' && ROLE_RANK[user.role] < ROLE_RANK.manager) {
    return c.json({ error: 'Only a manager files a document against an invoice' }, 403);
  }
  return c.json(await docs.uploadDocument(b, decodeFile(b, UPLOADED), user.id));
});

router.post('/:id/submit', async (c) => c.json(await docs.submitDocument(Number(c.req.param('id')))));

router.post('/:id/approve', requireRole('manager'), async (c) => {
  const b = await readBody(c).catch(() => ({}));
  return c.json(await docs.decideDocument(Number(c.req.param('id')), c.get('user'), 'approved', b?.comment));
});

router.post('/:id/reject', requireRole('manager'), async (c) => {
  const b = await readBody(c).catch(() => ({}));
  if (!isStr(b?.comment)) throw badReq('A brief explanation is required when rejecting (policy §6)');
  return c.json(await docs.decideDocument(Number(c.req.param('id')), c.get('user'), 'rejected', b.comment));
});

// Issuing is a manager's step, as the roles table has it: the approvals are
// on the content, and whoever issues supplies the file that goes out. The
// number is reserved first so the rendered file can carry it.
router.post('/:id/number', requireRole('manager'), async (c) => c.json(await docs.reserveNumber(Number(c.req.param('id')))));

router.post('/:id/issue', requireRole('manager'), async (c) => {
  const user = c.get('user');
  const doc = await docs.issueDocument(Number(c.req.param('id')), decodeFile(await readBody(c)), user.id);
  if (doc.doc_type === 'quote') {
    await notify.raise('quote.sent', {
      ref: { type: 'document', id: doc.id },
      subject: `Quote sent: ${doc.title} (${doc.doc_number})`,
      body: `${user.full_name} issued ${doc.title}, ${doc.doc_number}, for $${Number(doc.amount || 0).toFixed(2)}.\n\nOpen it: ${notify.link('/quotes')}`,
    });
    if (doc.linked_type === 'customer' && doc.linked_id) {
      await leads.addActivity(doc.linked_id, { kind: 'system', summary: `Quote ${doc.doc_number} sent (${fmtMoney(doc.amount)})` }, user.id);
    }
  }
  return c.json(doc);
});

router.post('/:id/revise', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  return c.json(await docs.reviseDocument(Number(c.req.param('id')), decodeFile(b), b?.note, c.get('user').id));
});

// An accepted quote becomes a real invoice with its own Sales number. The
// quote stays in the register and the two rows are linked.
router.post('/:id/convert', requireRole('manager'), async (c) => {
  const b = await readBody(c).catch(() => ({}));
  const quote = await get('SELECT id, doc_number, title, amount, linked_type, linked_id FROM documents WHERE id = ?', Number(c.req.param('id')));
  const answered = quote && (await get('SELECT outcome FROM quote_outcomes WHERE document_id = ?', quote.id))?.outcome === 'accepted';
  const made = await docs.convertQuoteToInvoice(Number(c.req.param('id')), b || {}, c.get('user').id);
  const user = c.get('user');
  if (!answered) await quoteTold(quote, 'accepted', null, user);
  if (quote.linked_type === 'customer' && quote.linked_id) {
    await leads.addActivity(quote.linked_id, { kind: 'system', summary: `Invoice ${made.invoice_number} raised from quote ${quote.doc_number}` }, user.id);
  }
  return c.json(made);
});

// What the customer said. Anyone records it — it is a sales step; a manager
// takes a slip back.
router.post('/:id/outcome', async (c) => {
  const b = await readBody(c);
  const doc = await docs.recordOutcome(Number(c.req.param('id')), b?.outcome, b?.reason, c.get('user').id);
  await quoteTold(doc, b?.outcome, b?.reason, c.get('user'));
  return c.json(doc);
});
router.delete('/:id/outcome', requireRole('manager'), async (c) => c.json(await docs.clearOutcome(Number(c.req.param('id')))));

const fmtMoney = (n) => `$${Number(n || 0).toFixed(2)}`;
async function quoteTold(doc, outcome, reason, user) {
  if (doc.linked_type === 'customer' && doc.linked_id) {
    await leads.addActivity(doc.linked_id, {
      kind: 'system',
      summary: outcome === 'accepted' ? `Quote ${doc.doc_number} accepted (${fmtMoney(doc.amount)})`
        : outcome === 'declined' ? `Quote ${doc.doc_number} declined: ${reason}`
          : `Quote ${doc.doc_number} expired`,
    }, user.id);
  }
  if (outcome === 'accepted' || outcome === 'declined') {
    await notify.raise(`quote.${outcome}`, {
      ref: { type: 'document', id: doc.id },
      subject: `Quote ${outcome}: ${doc.title} (${doc.doc_number})`,
      body: `${doc.doc_number} for ${fmtMoney(doc.amount)} was ${outcome}${reason ? ` — ${reason}` : ''}.\n\nOpen it: ${notify.link('/quotes')}`,
    });
  }
}

// An admin can delete a document (a quote too) whatever its status (James,
// 30 Sep 2026): a copy of its register row, versions, approvals and emails is
// kept in deleted_records, and its files stay in R2. Its number is not reused.
router.delete('/:id{[0-9]+}', requireRole('admin'), async (c) => {
  const b = await c.req.json().catch(() => ({}));
  return c.json({ ok: true, ...(await deletion.remove('document', Number(c.req.param('id')), c.get('user').id, b?.reason)) });
});

router.post('/:id/void', requireRole('manager'), async (c) => {
  const b = await readBody(c).catch(() => ({}));
  return c.json(await docs.voidDocument(Number(c.req.param('id')), b?.reason, c.get('user').id));
});

export default router;
// The Assets page takes a file the same way (routes/locker.js).
export { decodeFile, UPLOADED };
