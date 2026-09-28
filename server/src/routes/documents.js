const express = require('express');
const { get, all } = require('../db');
const { requireRole } = require('../auth');
const { bad, isStr, isId } = require('../validate');
const docs = require('../documents');
const { loadBrandVersion, loadActiveBrand } = require('../brand');
const notify = require('../notify');
const leads = require('../leads');

const router = express.Router();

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

// What the vault will take on top of that. A lab COA or a signed contract
// arrives as often as a scan as it does a PDF, so images belong here — but not
// in the set a generated document may claim to be. Google Analytics and Google
// Ads export their reports as CSV.
const UPLOADED = {
  ...GENERATED,
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  csv: 'text/csv',
};

function decodeFile(b, formats = GENERATED) {
  const format = String(b.file_format || 'pdf').toLowerCase();
  if (!formats[format]) throw new docs.DocError(400, `Unsupported file format "${format}"`);
  let bin;
  try {
    bin = Buffer.from(String(b.file_base64 || ''), 'base64');
  } catch {
    throw new docs.DocError(400, 'File data is not valid base64');
  }
  if (bin.length < 1) throw new docs.DocError(400, 'The generated file is empty');
  if (bin.length > MAX_BYTES) {
    throw new docs.DocError(400, `File is too large (${Math.round(bin.length / 1048576)} MB — the limit is ${Math.round(MAX_BYTES / 1048576)} MB)`);
  }
  return {
    bytes: bin, format, mime: formats[format],
    // What it was called when it arrived, which is not what it is called in
    // the bucket. Only an upload has one; a generated file is named from its
    // document number on the way out.
    filename: typeof b.filename === 'string' && b.filename.trim()
      ? b.filename.trim().split(/[\\/]/).pop().slice(0, 160)
      : undefined,
  };
}

// Service errors carry their own status; anything else is a genuine 500.
function handle(res, fn) {
  try {
    return res.json(fn());
  } catch (err) {
    if (err instanceof docs.DocError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
}

/* ------------------------------------------------------ the register itself */

router.get('/', (req, res) => {
  res.json(docs.listDocuments({
    doc_type: req.query.type, status: req.query.status,
    linked_type: req.query.linked_type, linked_id: req.query.linked_id,
    customer_id: req.query.customer_id, q: req.query.q,
    from: req.query.from, to: req.query.to,
  }));
});

/**
 * The technical data sheet format (spec §5). Served so the website resources
 * library can build its sheets from the same definition this renderer uses —
 * that is what "byte-for-byte the same document" needs to be more than a hope.
 * Public to any signed-in user; it is a format, and carries no measured values.
 */
router.get('/tds-format', (req, res) => res.json(require('../tds-format.json')));

// The brand a document renders under: its pinned version once issued, the
// active one while it is still a draft.
router.get('/brand', (req, res) => {
  res.json(req.query.version ? loadBrandVersion(Number(req.query.version)) : loadActiveBrand());
});

/**
 * Everything Invoice.tsx needs, shaped as its InvoiceData interface.
 *
 * This is the Sales-module mapping: customer, line items with their grades and
 * quantities, totals, and the terms. It lives on the server so the numbers on
 * the PDF are the numbers in the database, not a client-side re-derivation.
 */
router.get('/invoice-data/:invoiceId', (req, res) => {
  const id = Number(req.params.invoiceId);
  const inv = get(
    `SELECT i.*, c.name AS customer_name, c.contact_name, c.address, c.country, c.email,
            o.order_number
       FROM invoices i
       JOIN customers c ON c.id = i.customer_id
       LEFT JOIN orders o ON o.id = i.order_id
      WHERE i.id = ?`, id
  );
  if (!inv) return res.status(404).json({ error: 'Invoice not found' });

  const items = all(
    `SELECT ii.description, ii.quantity, ii.unit_price, m.code AS grade, m.unit
       FROM invoice_items ii LEFT JOIN minerals m ON m.id = ii.mineral_id
      WHERE ii.invoice_id = ? ORDER BY ii.id`, id
  );
  const lines = items.map((it) => ({
    description: it.description,
    grade: it.grade || undefined,
    quantity: it.quantity,
    unit: it.unit === 't' ? 'tons' : (it.unit || 'units'),
    unitPrice: it.unit_price,
    amount: Math.round(it.quantity * it.unit_price * 100) / 100,
  }));
  const subtotal = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;

  const brand = loadActiveBrand();
  const addressLines = String(inv.address || '').split('\n').map((l) => l.trim()).filter(Boolean);

  res.json({
    invoiceId: inv.id,
    // The number the document will carry. It is the invoice's own number —
    // the register does not mint a second identifier for the same invoice.
    docNumber: inv.invoice_number,
    issueDate: inv.issue_date,
    dueDate: inv.due_date || '',
    terms: inv.due_date ? termsFrom(inv.issue_date, inv.due_date) : 'On receipt',
    poNumber: inv.order_number || undefined,
    siteCode: inv.site_code || undefined,
    customer: {
      name: inv.customer_name,
      attention: inv.contact_name || undefined,
      address: addressLines,
      country: inv.country || undefined,
    },
    lines,
    subtotal,
    total: subtotal,
    currency: 'USD',
    // Placeholder until the remittance details are approved — spec §9 item 5.
    // Deliberately not invented here.
    remittance: [],
    notes: inv.notes || undefined,
    status: inv.status,
    brandVersion: brand.version,
  });
});

function termsFrom(issue, due) {
  const days = Math.round((Date.parse(due) - Date.parse(issue)) / 86400000);
  return Number.isFinite(days) && days > 0 ? `Net ${days}` : 'On receipt';
}

router.get('/:id', (req, res) => handle(res, () => docs.getDocument(Number(req.params.id))));

// Every version held for a document, newest first — the vault's history.
router.get('/:id/files', (req, res) => res.json(docs.listFiles(Number(req.params.id))));

// Sending an issued document to the customer: who it can go to and what went
// before, then the send itself (documents.js emailDocument). Anyone signed in —
// it is a sales step; the document itself was issued by a manager.
router.get('/:id/email', (req, res) => handle(res, () => docs.emailContext(Number(req.params.id), req.user)));
router.post('/:id/email', async (req, res, next) => {
  try {
    res.json(await docs.emailDocument(Number(req.params.id), req.body || {}, req.user));
  } catch (err) {
    if (err instanceof docs.DocError) return res.status(err.status).json({ error: err.message });
    next(err); // Express 4 does not catch a rejected handler by itself
  }
});

// The current file, or ?version=N for an earlier one. A superseded version
// keeps its own object, so an old link still returns what it always did.
router.get('/:id/file', (req, res) => {
  const id = Number(req.params.id);
  const doc = get('SELECT doc_number, file_key, file_format, title FROM documents WHERE id = ?', id);
  if (!doc) return res.status(404).json({ error: 'Document not found' });

  const file = req.query.version
    ? docs.readVersion(id, req.query.version)
    : (doc.file_key ? docs.readFile(doc.file_key) : null);
  if (!file) {
    return res.status(404).json({
      error: req.query.version
        ? `No version ${req.query.version} is held for this document`
        : 'No file has been stored for this document',
    });
  }

  // Uploaded files keep the name they arrived with; generated ones are named
  // from the document number, which is what a recipient will look for.
  const generated = `${doc.doc_number || doc.title.replace(/[^\w.-]+/g, '-')}.${doc.file_format || 'pdf'}`;
  const name = file.filename && !/^\d+-v\d+\./.test(file.filename) ? file.filename : generated;
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${String(name).replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.end(Buffer.from(file.data));
});

/* ----------------------------------------------------------------- lifecycle */

// Drafting is open to everyone (spec §7); issuing is what the tier matrix gates.
router.post('/', (req, res) => handle(res, () => docs.createDocument(req.body || {}, req.user.id)));

// The assets vault: a file this system did not generate, filed in the same
// register so there is one place to look for any AragoCor document.
router.post('/upload', (req, res) =>
  handle(res, () => docs.uploadDocument(req.body || {}, decodeFile(req.body || {}, UPLOADED), req.user.id)));

router.post('/:id/submit', (req, res) => handle(res, () => docs.submitDocument(Number(req.params.id))));

router.post('/:id/approve', requireRole('manager'), (req, res) =>
  handle(res, () => docs.decideDocument(Number(req.params.id), req.user, 'approved', req.body?.comment)));

router.post('/:id/reject', requireRole('manager'), (req, res) => {
  if (!isStr(req.body?.comment)) return bad(res, 'A brief explanation is required when rejecting (policy §6)');
  return handle(res, () => docs.decideDocument(Number(req.params.id), req.user, 'rejected', req.body.comment));
});

// Issuing is a manager's step, as the roles table has it: the approvals are
// on the content, and whoever issues supplies the file that goes out. The
// number is reserved first so the rendered file can carry it.
router.post('/:id/number', requireRole('manager'), (req, res) => handle(res, () => docs.reserveNumber(Number(req.params.id))));

router.post('/:id/issue', requireRole('manager'), (req, res) =>
  handle(res, () => {
    const doc = docs.issueDocument(Number(req.params.id), decodeFile(req.body || {}), req.user.id);
    if (doc.doc_type === 'quote') {
      notify.raise('quote.sent', {
        ref: { type: 'document', id: doc.id },
        subject: `Quote sent: ${doc.title} (${doc.doc_number})`,
        body: `${req.user.full_name} issued ${doc.title}, ${doc.doc_number}, for $${Number(doc.amount || 0).toFixed(2)}.\n\nOpen it: ${notify.link('/quotes')}`,
      });
      if (doc.linked_type === 'customer' && doc.linked_id) {
        leads.addActivity(doc.linked_id, { kind: 'system', summary: `Quote ${doc.doc_number} sent (${fmtMoney(doc.amount)})` }, req.user.id);
      }
    }
    return doc;
  }));

router.post('/:id/revise', requireRole('manager'), (req, res) =>
  handle(res, () => docs.reviseDocument(Number(req.params.id), decodeFile(req.body || {}), req.body?.note, req.user.id)));

// An accepted quote becomes a real invoice, with its own number from the Sales
// module. The quote stays in the register and the two rows are linked.
router.post('/:id/convert', requireRole('manager'), (req, res) =>
  handle(res, () => {
    const quote = get('SELECT id, doc_number, title, amount, linked_type, linked_id FROM documents WHERE id = ?', Number(req.params.id));
    const answered = quote && get('SELECT outcome FROM quote_outcomes WHERE document_id = ?', quote.id)?.outcome === 'accepted';
    const made = docs.convertQuoteToInvoice(Number(req.params.id), req.body || {}, req.user.id);
    if (!answered) quoteTold(quote, 'accepted', null, req.user); // converting is the yes, unless it was recorded already
    if (quote.linked_type === 'customer' && quote.linked_id) {
      leads.addActivity(quote.linked_id, { kind: 'system', summary: `Invoice ${made.invoice_number} raised from quote ${quote.doc_number}` }, req.user.id);
    }
    return made;
  }));

// What the customer said. Anyone records it — it is a sales step; a manager
// takes a slip back.
router.post('/:id/outcome', (req, res) =>
  handle(res, () => {
    const b = req.body || {};
    const doc = docs.recordOutcome(Number(req.params.id), b.outcome, b.reason, req.user.id);
    quoteTold(doc, b.outcome, b.reason, req.user);
    return doc;
  }));
router.delete('/:id/outcome', requireRole('manager'), (req, res) => handle(res, () => docs.clearOutcome(Number(req.params.id))));

// A quote's moves on its company's timeline, and to whoever asked to hear.
function quoteTold(doc, outcome, reason, user) {
  if (doc.linked_type === 'customer' && doc.linked_id) {
    leads.addActivity(doc.linked_id, {
      kind: 'system',
      summary: outcome === 'accepted' ? `Quote ${doc.doc_number} accepted (${fmtMoney(doc.amount)})`
        : outcome === 'declined' ? `Quote ${doc.doc_number} declined: ${reason}`
          : `Quote ${doc.doc_number} expired`,
    }, user.id);
  }
  if (outcome === 'accepted' || outcome === 'declined') {
    notify.raise(`quote.${outcome}`, {
      ref: { type: 'document', id: doc.id },
      subject: `Quote ${outcome}: ${doc.title} (${doc.doc_number})`,
      body: `${doc.doc_number} for ${fmtMoney(doc.amount)} was ${outcome}${reason ? ` — ${reason}` : ''}.\n\nOpen it: ${notify.link('/quotes')}`,
    });
  }
}
const fmtMoney = (n) => `$${Number(n || 0).toFixed(2)}`;

router.post('/:id/void', requireRole('manager'), (req, res) =>
  handle(res, () => docs.voidDocument(Number(req.params.id), req.body?.reason, req.user.id)));

module.exports = router;
// The Assets page takes a file the same way (routes/locker.js).
module.exports.decodeFile = decodeFile;
module.exports.UPLOADED = UPLOADED;
