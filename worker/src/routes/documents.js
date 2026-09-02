import { Hono } from 'hono';
import { get, all, blobBytes } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, readBody } from '../validate.js';
import * as docs from '../documents.js';
import TDS_FORMAT from '../../../server/src/tds-format.json' with { type: 'json' };
import { loadActiveBrand, loadBrandVersion } from '../brand.js';

const router = new Hono();

// Generated files come up from the browser as base64 — the client renders them
// (spec §6: no headless browser on Workers).
const MAX_BYTES = 850_000;

// What this system produces.
const GENERATED = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// What the vault will take on top of that: a lab COA or a signed contract
// arrives as often as a scan as it does a PDF.
const UPLOADED = {
  ...GENERATED,
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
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
    throw badReq(`File is too large (${Math.round(bytes.length / 1024)} KB — the limit is ${Math.round(MAX_BYTES / 1024)} KB)`);
  }
  return { bytes, format, mime: formats[format] };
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

  const items = await all(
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
  const brand = await loadActiveBrand();

  return c.json({
    invoiceId: inv.id,
    // The invoice's own number — the register does not mint a second
    // identifier for the same invoice.
    docNumber: inv.invoice_number,
    issueDate: inv.issue_date,
    dueDate: inv.due_date || '',
    terms: inv.due_date ? termsFrom(inv.issue_date, inv.due_date) : 'On receipt',
    poNumber: inv.order_number || undefined,
    siteCode: inv.site_code || undefined,
    customer: {
      name: inv.customer_name,
      attention: inv.contact_name || undefined,
      address: String(inv.address || '').split('\n').map((l) => l.trim()).filter(Boolean),
      country: inv.country || undefined,
    },
    lines,
    subtotal,
    total: subtotal,
    currency: 'USD',
    // Placeholder until remittance details are approved — spec §9 item 5.
    remittance: [],
    notes: inv.notes || undefined,
    status: inv.status,
    brandVersion: brand.version,
  });
});

router.get('/:id', async (c) => c.json(await docs.getDocument(Number(c.req.param('id')))));

router.get('/:id/file', async (c) => {
  const doc = await get('SELECT doc_number, file_key, file_format, title FROM documents WHERE id = ?', Number(c.req.param('id')));
  if (!doc || !doc.file_key) return c.json({ error: 'No file has been stored for this document' }, 404);
  const file = await docs.readFile(doc.file_key);
  if (!file) return c.json({ error: 'The stored file is missing' }, 404);
  const name = `${doc.doc_number || doc.title.replace(/[^\w.-]+/g, '-')}.${doc.file_format || 'pdf'}`;
  return new Response(blobBytes(file.data), {
    headers: {
      'Content-Type': file.mime,
      'Content-Disposition': `${c.req.query('download') ? 'attachment' : 'inline'}; filename="${name}"`,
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
  return c.json(await docs.uploadDocument(b, decodeFile(b, UPLOADED), c.get('user').id));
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

router.post('/:id/issue', async (c) =>
  c.json(await docs.issueDocument(Number(c.req.param('id')), decodeFile(await readBody(c)), c.get('user').id)));

router.post('/:id/revise', requireRole('manager'), async (c) => {
  const b = await readBody(c);
  return c.json(await docs.reviseDocument(Number(c.req.param('id')), decodeFile(b), b?.note, c.get('user').id));
});

// An accepted quote becomes a real invoice with its own Sales number. The
// quote stays in the register and the two rows are linked.
router.post('/:id/convert', requireRole('manager'), async (c) => {
  const b = await readBody(c).catch(() => ({}));
  return c.json(await docs.convertQuoteToInvoice(Number(c.req.param('id')), b || {}, c.get('user').id));
});

router.post('/:id/void', requireRole('manager'), async (c) => {
  const b = await readBody(c).catch(() => ({}));
  return c.json(await docs.voidDocument(Number(c.req.param('id')), b?.reason, c.get('user').id));
});

export default router;
