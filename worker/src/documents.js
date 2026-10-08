// Async port of server/src/documents.js for D1. Same rules, same messages.
//
// The register: creation, approval, issue, void, reissue. Numbers allocate at
// issue; documents are voided, never deleted; every document pins the
// brand_version it was generated under. Approval reuses the expense approval
// matrix (policy §4) rather than defining a second one.
import { get, all, run, batch } from './db.js';
import { allocateDocNumber } from './doc-numbering.js';
import { today, addDays, isDate } from './validate.js';
import { loadActiveBrand, paymentGaps } from './brand.js';
import * as store from './vault-store.js';
import { approvalRequirement, ApiError, nextInvoiceNumber, withDocNumberRetry, bumpPipelineStage, assertBillable, invoiceLinesStatement } from './services.js';
import * as ads from './ads.js';
import { sendMail, setting } from './notify.js';
import { keyValue } from './keys.js';
import { addActivity } from './leads.js';
import { INVOICE_TOTAL, round2 } from './money.js';

export const DOC_TYPES = [
  'invoice', 'quote', 'purchase_order', 'sample_dispatch',
  'tds', 'presentation', 'letter', 'uploaded',
];

// Types whose issue waits for a review vote. Only the technical data sheet:
// it carries lab claims, so someone other than its author reads it first. A
// quote or an invoice is signed off by the manager who issues it (server/src/
// documents.js says why); the amount is still worked out on the server.
export const APPROVAL_GATED = ['tds'];

export function requirementFor(doc) {
  if (!APPROVAL_GATED.includes(doc.doc_type)) return { count: 0, minAdmin: 0 };
  return { count: 1, minAdmin: 0 };
}

export async function approvalState(doc) {
  const requirement = requirementFor(doc);
  const approvals = await all(
    `SELECT da.decision, da.comment, da.created_at, u.full_name AS approver, u.role AS approver_role
       FROM document_approvals da JOIN users u ON u.id = da.approver_id
      WHERE da.document_id = ? ORDER BY da.id`,
    doc.id
  );
  const approved = approvals.filter((a) => a.decision === 'approved');
  const adminApprovedCount = approved.filter((a) => a.approver_role === 'admin').length;
  return {
    requirement,
    approvals,
    approvedCount: approved.length,
    adminApprovedCount,
    satisfied: approved.length >= requirement.count && adminApprovedCount >= requirement.minAdmin,
  };
}

/**
 * The register has to say who each document is FOR, and a document reaches its
 * customer by a different road depending on what it is linked to. Resolving
 * that here keeps the browsing UI from fetching six endpoints to label one row.
 */
/** A payload that will not parse must not take the register down with it. */
function parsePayload(json) {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    console.warn('[documents] unreadable payload_json');
    return null;
  }
}

const LIST_SQL = `
  SELECT d.*, u.full_name AS created_by_name, v.full_name AS voided_by_name,
         (SELECT COUNT(*) FROM document_revisions r WHERE r.document_id = d.id) AS revision_count,
         COALESCE(ci.id, co.id, cs.id, cc.id)          AS customer_id,
         COALESCE(ci.name, co.name, cs.name, cc.name)  AS customer,
         COALESCE(i.invoice_number, o.order_number, sa.sample_no, e.expense_number, ms.code) AS source,
         src.doc_number AS source_document_number,
         -- A converted quote points at its invoice from the moment of
         -- conversion: the Sales invoice has its number before its document
         -- is issued, and until then "To invoice" must not be offered again.
         COALESCE(
           (SELECT invoice_number FROM invoices WHERE quote_document_id = d.id AND status != 'void' LIMIT 1),
           (SELECT COALESCE(c.doc_number, conv_inv.invoice_number) FROM documents c
              LEFT JOIN invoices conv_inv ON c.linked_type = 'invoice' AND conv_inv.id = c.linked_id
             WHERE c.source_document_id = d.id AND c.status != 'void' AND IFNULL(conv_inv.status, '') != 'void' LIMIT 1)) AS converted_to_number,
         qo.outcome, qo.reason AS outcome_reason, qo.decided_at AS outcome_at
    FROM documents d
    LEFT JOIN quote_outcomes qo ON qo.document_id = d.id
    JOIN users u ON u.id = d.created_by
    LEFT JOIN users v ON v.id = d.voided_by
    LEFT JOIN invoices  i  ON d.linked_type = 'invoice'  AND i.id  = d.linked_id
    LEFT JOIN customers ci ON ci.id = i.customer_id
    LEFT JOIN orders    o  ON d.linked_type = 'sale'     AND o.id  = d.linked_id
    LEFT JOIN customers co ON co.id = o.customer_id
    LEFT JOIN samples   sa ON d.linked_type = 'sample'   AND sa.id = d.linked_id
    LEFT JOIN customers cs ON cs.id = sa.customer_id
    LEFT JOIN customers cc ON d.linked_type = 'customer' AND cc.id = d.linked_id
    LEFT JOIN expenses  e  ON d.linked_type = 'expense'  AND e.id  = d.linked_id
    LEFT JOIN mine_sites ms ON d.linked_type = 'site'    AND ms.id = d.linked_id
    LEFT JOIN documents src ON src.id = d.source_document_id`;

export async function listDocuments(filters = {}) {
  const clauses = [];
  const params = [];
  if (filters.doc_type) { clauses.push('d.doc_type = ?'); params.push(filters.doc_type); }
  if (filters.status) { clauses.push('d.status = ?'); params.push(filters.status); }
  if (filters.linked_type) { clauses.push('d.linked_type = ?'); params.push(filters.linked_type); }
  if (filters.linked_id) { clauses.push('d.linked_id = ?'); params.push(Number(filters.linked_id)); }
  if (filters.customer_id) {
    clauses.push('COALESCE(ci.id, co.id, cs.id, cc.id) = ?');
    params.push(Number(filters.customer_id));
  }
  // Dates filter on the issue date where there is one — that is the date anyone
  // would look for, not the day the draft was started.
  if (filters.from) { clauses.push('date(COALESCE(d.issued_at, d.created_at)) >= date(?)'); params.push(filters.from); }
  if (filters.to) { clauses.push('date(COALESCE(d.issued_at, d.created_at)) <= date(?)'); params.push(filters.to); }
  if (filters.q) {
    clauses.push('(d.doc_number LIKE ? OR d.title LIKE ? OR COALESCE(ci.name, co.name, cs.name, cc.name) LIKE ?)');
    const like = `%${String(filters.q).trim()}%`;
    params.push(like, like, like);
  }
  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  return all(`${LIST_SQL}${where} ORDER BY d.id DESC`, ...params);
}

export async function getDocument(id) {
  const doc = await get(`${LIST_SQL} WHERE d.id = ?`, id);
  if (!doc) throw new ApiError(404, 'Document not found');
  return {
    ...doc,
    payload: parsePayload(doc.payload_json),
    ...(await approvalState(doc)),
    revisions: await all(
      `SELECT r.revision_no, r.file_key, r.note, r.created_at, u.full_name AS created_by_name
         FROM document_revisions r JOIN users u ON u.id = r.created_by
        WHERE r.document_id = ? ORDER BY r.revision_no`,
      id
    ),
  };
}


/**
 * What a gated document commits to decides how many approvals it needs, so it
 * is worked out here, never taken from the request: an invoice's from its
 * lines in Sales, a quotation's (or purchase order's) from its own priced lines
 * plus freight. Those payloads are rewritten with the same figures, so the
 * document shows exactly the total it is approved for. A data sheet commits to
 * no money at all.
 */
async function priceDocument(input) {
  if (input.doc_type === 'invoice') {
    if (input.linked_type !== 'invoice' || !input.linked_id) {
      throw new ApiError(400, 'An invoice document must be linked to the invoice it renders');
    }
    const row = await get(
      `SELECT i.status, ${INVOICE_TOTAL('i.id')} AS total
         FROM invoices i WHERE i.id = ?`,
      input.linked_id
    );
    if (!row) throw new ApiError(400, 'That invoice does not exist');
    if (row.status === 'void') throw new ApiError(409, 'This invoice is void — no document can be made for it');
    return { amount: round2(row.total), payload: input.payload };
  }
  if (input.doc_type === 'quote' || input.doc_type === 'purchase_order') {
    const p = input.payload || {};
    const lines = Array.isArray(p.lines) ? p.lines : [];
    if (!lines.length) throw new ApiError(400, 'Add at least one priced line');
    const priced = lines.map((l) => {
      const quantity = Number(l.quantity);
      const unitPrice = Number(l.unitPrice);
      if (!(quantity > 0) || !(unitPrice >= 0) || !Number.isFinite(quantity * unitPrice)) {
        throw new ApiError(400, 'Every line needs a quantity above 0 and a price of 0 or more');
      }
      return { ...l, quantity, unitPrice, amount: round2(quantity * unitPrice) };
    });
    const freight = p.freight === undefined || p.freight === null || p.freight === '' ? undefined : Number(p.freight);
    if (freight !== undefined && !(freight >= 0)) throw new ApiError(400, 'Freight must be a number of 0 or more');
    const subtotal = round2(priced.reduce((a, l) => a + l.amount, 0));
    const total = round2(subtotal + (freight || 0));
    return { amount: total, payload: { ...p, lines: priced, subtotal, freight, total } };
  }
  if (input.doc_type === 'tds') return { amount: null, payload: input.payload };
  return { amount: input.amount ?? null, payload: input.payload };
}

export async function createDocument(input, userId) {
  if (!DOC_TYPES.includes(input.doc_type)) {
    throw new ApiError(400, `Unknown document type "${input.doc_type}"`);
  }
  if (!input.title || !String(input.title).trim()) {
    throw new ApiError(400, 'A document title is required');
  }
  await assertLinkExists(input);
  const { amount, payload } = await priceDocument(input);
  const brand = await loadActiveBrand();
  const r = await run(
    `INSERT INTO documents
       (doc_type, title, linked_type, linked_id, site_code, amount,
        payload_json, source_document_id, brand_version, template_version, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
    input.doc_type, String(input.title).trim(),
    input.linked_type ?? null, input.linked_id ?? null,
    input.site_code ?? null, amount,
    payload ? JSON.stringify(payload) : null,
    input.source_document_id ?? null,
    brand.version, input.template_version ?? 1, userId
  );
  return getDocument(Number(r.lastInsertRowid));
}

export async function submitDocument(id) {
  const doc = await get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new ApiError(404, 'Document not found');
  if (doc.status !== 'draft') throw new ApiError(409, `Document is already ${doc.status}`);
  const { requirement } = await approvalState(doc);
  if (requirement.count === 0) return getDocument(id);
  await run(`UPDATE documents SET status = 'pending_approval' WHERE id = ?`, id);
  return getDocument(id);
}

export async function decideDocument(id, approver, decision, comment) {
  const doc = await get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new ApiError(404, 'Document not found');
  if (doc.status !== 'pending_approval') {
    throw new ApiError(409, `Document is ${doc.status} — only a document awaiting approval can be decided`);
  }
  if (doc.created_by === approver.id) {
    throw new ApiError(409, 'You cannot approve a document you created (policy §4)');
  }
  if (await get('SELECT id FROM document_approvals WHERE document_id = ? AND approver_id = ?', id, approver.id)) {
    throw new ApiError(409, 'You have already reviewed this document');
  }
  if (decision === 'rejected' && !(comment && String(comment).trim())) {
    throw new ApiError(400, 'A brief explanation is required when rejecting (policy §6)');
  }
  await run(
    'INSERT INTO document_approvals (document_id, approver_id, decision, comment) VALUES (?, ?, ?, ?)',
    id, approver.id, decision, comment ? String(comment).trim() : null
  );
  // A rejection returns the document to draft: the creator fixes the figure and
  // resubmits, and the vote stays in the history.
  if (decision === 'rejected') {
    await run(`UPDATE documents SET status = 'draft' WHERE id = ?`, id);
  }
  return getDocument(id);
}

/**
 * An invoice carries the number its invoice record already has — the Sales
 * module minted it, the customer has seen it, and a second identifier for the
 * same invoice helps nobody. Everything else allocates from the register.
 */
async function numberFor(doc) {
  if (doc.doc_type === 'invoice') {
    if (doc.linked_type !== 'invoice' || !doc.linked_id) {
      throw new ApiError(409, 'An invoice document must be linked to the invoice it renders');
    }
    const invoice = await get('SELECT invoice_number FROM invoices WHERE id = ?', doc.linked_id);
    if (!invoice) throw new ApiError(409, 'The linked invoice no longer exists');
    return invoice.invoice_number;
  }
  if (doc.doc_type === 'uploaded') return null;
  return allocateDocNumber(doc.doc_type, { siteCode: doc.site_code });
}

/* -------------------------------------------------------------- the vault */

/** The next version number for a document's file. Versions never rewind. */
async function nextVersion(documentId) {
  const row = await get('SELECT MAX(version) AS v FROM document_files WHERE document_id = ?', documentId);
  return (row?.v || 0) + 1;
}

/**
 * Put the bytes in R2 and index them in D1.
 *
 * The order matters: object first, then the index row. An object with no index
 * row is unreferenced clutter; an index row with no object is a broken
 * download, which is worse. The index write is returned as a statement so the
 * caller can batch it with the rest of the flow.
 */
async function putObject(documentId, file, { version, note, userId }) {
  const v = version ?? await nextVersion(documentId);
  const key = store.objectKey(documentId, v, file.format);
  await store.put(key, file.bytes, { contentType: file.mime, filename: file.filename });
  return {
    key,
    stmt: {
      sql: `INSERT INTO document_files
              (document_id, version, r2_key, filename, content_type, size, note, uploaded_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        documentId, v, key,
        file.filename || `${documentId}-v${v}.${file.format}`,
        file.mime, file.bytes.length, note ?? null, userId ?? null,
      ],
    },
  };
}

/** Every version of a document's file, newest first. */
export function listFiles(documentId) {
  return all(
    `SELECT f.id, f.version, f.r2_key, f.filename, f.content_type, f.size, f.note,
            f.uploaded_at, u.full_name AS uploaded_by_name
       FROM document_files f
       LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE f.document_id = ? ORDER BY f.version DESC`,
    documentId
  );
}

// What a document may be filed against, and where to check it exists. A link
// to a record that is not there would list the document beside nothing (WP-2).
const LINK_TABLES = { invoice: 'invoices', customer: 'customers', sample: 'samples', expense: 'expenses', site: 'mine_sites', sale: 'orders' };
async function assertLinkExists(input) {
  if (input.linked_type == null || input.linked_type === '') return;
  const kind = String(input.linked_type);
  const table = LINK_TABLES[kind];
  if (!table) throw new ApiError(400, `A document cannot be filed against "${kind}"`);
  const linked = input.linked_id ? await get(`SELECT id FROM ${table} WHERE id = ?`, Number(input.linked_id)) : null;
  if (!linked) throw new ApiError(400, `That ${kind} does not exist`);
}

/** Refuses unless the document may be issued now. */
async function assertIssuable(doc) {
  if (!doc) throw new ApiError(404, 'Document not found');
  if (doc.status === 'issued') throw new ApiError(409, 'Document is already issued');
  if (doc.status === 'void') throw new ApiError(409, 'A void document cannot be issued');
  const state = await approvalState(doc);
  if (!state.satisfied) {
    const need = state.requirement;
    throw new ApiError(
      409,
      `This document needs ${need.count} approval${need.count === 1 ? '' : 's'}` +
      (need.minAdmin ? `, at least ${need.minAdmin} from an executive` : '') +
      ` — it has ${state.approvedCount}`
    );
  }
  if (doc.doc_type === 'invoice') {
    if (doc.linked_type === 'invoice' && doc.linked_id) {
      const inv = await get('SELECT status FROM invoices WHERE id = ?', doc.linked_id);
      if (!inv || inv.status === 'void') throw new ApiError(409, 'This invoice is void — its document cannot be issued');
    }
    await assertPaymentDetails();
  }
}

/**
 * An invoice prints "How to pay" from Settings → Brand. Until finance has
 * filled in the bank details there, the PDF would carry placeholders, so no
 * invoice document is issued or reissued (WP-11).
 */
async function assertPaymentDetails() {
  const gaps = paymentGaps((await loadActiveBrand()).payment);
  if (gaps.length) {
    throw new ApiError(409, `Fill in the payment details on Settings → Brand before issuing an invoice (missing: ${gaps.join(', ')})`);
  }
}

/**
 * The number a document will be issued under, given out just before its PDF
 * is rendered so the file carries it — a quote or data sheet rendered first
 * would print its draft placeholder. Asking again returns the same number, so
 * a retried issue burns nothing; only an issue abandoned after this call
 * leaves a gap. Invoice documents already know theirs: the invoice's own.
 */
export async function reserveNumber(id) {
  const doc = await get('SELECT * FROM documents WHERE id = ?', id);
  await assertIssuable(doc);
  if (!doc.doc_number) {
    const docNumber = await numberFor(doc);
    if (docNumber) await run('UPDATE documents SET doc_number = ? WHERE id = ? AND doc_number IS NULL', docNumber, id);
  }
  return getDocument(id);
}

export async function issueDocument(id, file, userId) {
  const doc = await get('SELECT * FROM documents WHERE id = ?', id);
  await assertIssuable(doc);

  // Reads and validation are done; the two writes that must not separate go in
  // one batch. The number is resolved first — reserved already, or read from
  // the invoice record — so nothing is burned if the batch fails.
  const docNumber = doc.doc_number || await numberFor(doc);
  const { key, stmt } = await putObject(id, file, { userId });
  await batch([
    stmt,
    {
      sql: `UPDATE documents
               SET doc_number = ?, status = 'issued', issued_at = datetime('now'),
                   file_key = ?, file_format = ?, file_size = ?
             WHERE id = ?`,
      params: [docNumber, key, file.format, file.bytes.length, id],
    },
  ]);
  return getDocument(id);
}

/**
 * Put a file this system did not generate into the register — a lab COA, the
 * OMRI listing, a signed contract. One place to look for any AragoCor
 * document, not two. It lands issued and unnumbered: nothing was drafted or
 * approved, and the sequences belong to documents this system produced.
 * `note` goes on the file's first version, where Documents shows it.
 */
export async function uploadDocument(input, file, userId, { note } = {}) {
  if (!input.title || !String(input.title).trim()) {
    throw new ApiError(400, 'A title is required so the file can be found again');
  }
  await assertLinkExists(input);
  const brand = await loadActiveBrand();
  const r = await run(
    `INSERT INTO documents
       (doc_type, title, linked_type, linked_id, site_code, brand_version,
        template_version, status, file_format, file_size, created_by, issued_at)
     VALUES ('uploaded', ?, ?, ?, ?, ?, 1, 'issued', ?, ?, ?, datetime('now'))`,
    String(input.title).trim(),
    input.linked_type ?? null, input.linked_id ?? null, input.site_code ?? null,
    brand.version, file.format, file.bytes.length, userId
  );
  const id = Number(r.lastInsertRowid);
  try {
    const { key, stmt } = await putObject(id, file, { userId, note });
    await batch([
      stmt,
      { sql: 'UPDATE documents SET file_key = ? WHERE id = ?', params: [key, id] },
    ]);
  } catch (err) {
    // The file never made it into the vault. Take the row back out, or the
    // register would list an issued document with nothing behind it, and
    // every retry would add another. (Documents are voided, never deleted —
    // but this one never became a document.)
    await run('DELETE FROM documents WHERE id = ?', id).catch(() => {});
    throw err;
  }
  return getDocument(id);
}

export async function reviseDocument(id, file, note, userId) {
  const doc = await get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new ApiError(404, 'Document not found');
  if (doc.status !== 'issued') throw new ApiError(409, 'Only an issued document can be reissued');
  if (doc.doc_type === 'invoice') {
    if (doc.linked_type === 'invoice' && doc.linked_id) {
      const inv = await get('SELECT status FROM invoices WHERE id = ?', doc.linked_id);
      if (!inv || inv.status === 'void') throw new ApiError(409, 'This invoice is void — its document cannot be reissued');
    }
    await assertPaymentDetails();
  }

  const nextNo = ((await get('SELECT MAX(revision_no) AS n FROM document_revisions WHERE document_id = ?', id))?.n || 1) + 1;
  const { key, stmt } = await putObject(id, file, { note, userId });
  await batch([
    stmt,
    {
      sql: `INSERT INTO document_revisions (document_id, revision_no, file_key, note, created_by) VALUES (?, ?, ?, ?, ?)`,
      params: [id, nextNo, key, note ? String(note).trim() : null, userId],
    },
    // The number a customer already has does not change on a reissue.
    { sql: 'UPDATE documents SET file_key = ?, file_size = ? WHERE id = ?', params: [key, file.bytes.length, id] },
  ]);
  return getDocument(id);
}

/**
 * Turn an accepted quote into a real invoice.
 *
 * A quote is only a document — it commits to nothing, moves no stock and takes
 * no payment — so its lines live in the document's own payload. Accepting one
 * means a real invoices row with its own number from the Sales module, so
 * payments and receivables work as they do for any other invoice. The quote is
 * left alone and the two register rows are linked.
 */
export async function convertQuoteToInvoice(id, opts, userId) {
  const quote = await get('SELECT * FROM documents WHERE id = ?', id);
  if (!quote) throw new ApiError(404, 'Document not found');
  if (quote.doc_type !== 'quote') throw new ApiError(409, 'Only a quote can be converted to an invoice');
  if (quote.status !== 'issued') {
    throw new ApiError(409, 'Only an issued quote can be converted — a customer cannot accept a draft');
  }
  // One quote, one live invoice (WP-4b): the invoice itself says so, whatever
  // happened to its document since; the database's unique index says it too.
  const live = await get(`SELECT invoice_number FROM invoices WHERE quote_document_id = ? AND status != 'void'`, id);
  if (live) throw new ApiError(409, `This quote has already been converted (invoice ${live.invoice_number})`);
  // Invoices raised before the column existed are found through their
  // document, unless the invoice itself has since been voided.
  const existing = await get(
    `SELECT c.id, c.doc_number FROM documents c
      WHERE c.source_document_id = ? AND c.doc_type = 'invoice' AND c.status != 'void'
        AND NOT EXISTS (SELECT 1 FROM invoices i WHERE c.linked_type = 'invoice' AND i.id = c.linked_id AND i.status = 'void')`,
    id
  );
  if (existing) {
    throw new ApiError(409, `This quote has already been converted (document ${existing.doc_number || existing.id})`);
  }

  const payload = parsePayload(quote.payload_json);
  if (!payload || !Array.isArray(payload.lines) || payload.lines.length === 0) {
    throw new ApiError(409, 'This quote has no line items to carry across');
  }
  const customerId = payload.customerId;
  if (!customerId || !(await get('SELECT id FROM customers WHERE id = ?', customerId))) {
    throw new ApiError(409, 'The quote is not linked to a customer that still exists');
  }

  if (opts.issue_date != null && opts.issue_date !== '' && !isDate(opts.issue_date)) throw new ApiError(400, 'Issue date must be YYYY-MM-DD');
  if (opts.due_date != null && opts.due_date !== '' && !isDate(opts.due_date)) throw new ApiError(400, 'Due date must be YYYY-MM-DD');
  const issueDate = opts.issue_date || today();
  // The due date: given, or read from the quote's terms ("Net 30 from invoice
  // date" → issue date + 30 days), else nobody has said when it falls due. A
  // period beyond ten years is a typo, not terms.
  const netDays = String(payload.terms || '').match(/net\s*(\d+)/i);
  const termDays = netDays && Number(netDays[1]) <= 3660 ? Number(netDays[1]) : null;
  const dueDate = opts.due_date || (termDays != null ? addDays(issueDate, termDays) : null);
  if (!dueDate) throw new ApiError(400, 'Set a due date — the quote\'s terms do not say when the invoice falls due');
  if (dueDate < issueDate) throw new ApiError(400, 'The due date cannot be before the invoice date');
  const siteCode = quote.site_code || 'CA-STK-01';

  // Every line the customer said yes to, freight included: the quote's total
  // is what Google Ads was told, and the invoice must come to the same figure.
  const freight = Number(payload.freight) > 0 ? round2(Number(payload.freight)) : 0;
  const lines = payload.lines.map((l) => ({ mineralId: l.mineralId ?? null, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice }));
  if (freight > 0) lines.push({ mineralId: null, description: 'Freight', quantity: 1, unitPrice: freight });
  const invoiceTotal = round2(lines.reduce((sum, l) => sum + round2(Number(l.quantity) * Number(l.unitPrice)), 0));
  const customerPo = String(payload.reference || '').trim() || null;
  // An invoice for nothing could never be paid (WP-4a): refused here as on
  // every other way of raising one.
  assertBillable(lines.map((l) => ({ quantity: l.quantity, unit_price: l.unitPrice })));

  // The invoice takes its number from the Sales module, like every other one.
  // No "Converted from quote …" note: notes print on the customer's PDF, and
  // the link is quote_document_id. The invoice, its lines and its register
  // row go in one batch (WP-4b, DATA-3): a failure part-way leaves nothing,
  // so the quote is still convertible and never twice.
  const brand = await loadActiveBrand();
  const customerName = payload.customer?.name ?? 'customer';
  const { number, invoiceId, docId } = await withDocNumberRetry(async () => {
    const number = await nextInvoiceNumber(issueDate);
    let results;
    try {
      results = await batch([
      {
        sql: `INSERT INTO invoices (invoice_number, customer_id, site_code, issue_date, due_date, notes, customer_po, quote_document_id, created_by)
              VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        params: [number, customerId, siteCode, issueDate, dueDate, customerPo, quote.id, userId],
      },
      invoiceLinesStatement(number, lines.map((l) => ({ mineral_id: l.mineralId, description: l.description, quantity: l.quantity, unit_price: l.unitPrice }))),
      {
        sql: `INSERT INTO documents
                (doc_type, title, linked_type, linked_id, site_code, amount,
                 payload_json, source_document_id, brand_version, template_version, status, created_by)
              VALUES ('invoice', ?, 'invoice', (SELECT id FROM invoices WHERE invoice_number = ?), ?, ?, NULL, ?, ?, 1, 'draft', ?)`,
        params: [`Invoice ${number} — ${customerName}`, number, siteCode, invoiceTotal, quote.id, brand.version, userId],
      },
    ]);
    } catch (err) {
      // Two conversions of one quote at the same moment: the checks above let
      // both through, the index lets one in. The other is told, not a 500.
      if (/UNIQUE constraint failed: invoices\.quote_document_id/.test(String(err?.message))) {
        throw new ApiError(409, 'This quote has already been converted');
      }
      throw err;
    }
    return { number, invoiceId: Number(results[0].meta.last_row_id), docId: Number(results[2].meta.last_row_id) };
  });
  const doc = await getDocument(docId);
  // An invoice raised from it is the customer's yes.
  await run(
    `INSERT INTO quote_outcomes (document_id, outcome, reason, decided_at, decided_by) VALUES (?, 'accepted', NULL, date('now'), ?)
     ON CONFLICT (document_id) DO UPDATE SET outcome = 'accepted', reason = NULL, decided_at = excluded.decided_at, decided_by = excluded.decided_by`,
    quote.id, userId ?? null
  );
  // What Google is told the yes was worth is what the invoice bills.
  await ads.milestone(customerId, 'quote_accepted', { value: invoiceTotal });

  return { invoice_id: invoiceId, invoice_number: number, invoice_total: invoiceTotal, due_date: dueDate, document: doc };
}

/**
 * What the customer said to a quote: accepted, declined (with the reason), or
 * expired. Only an issued quote has an answer; converting it records
 * 'accepted' by itself. Clearing takes the answer back (a slip).
 */
export async function recordOutcome(id, outcome, reason, userId) {
  const doc = await get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new ApiError(404, 'Document not found');
  if (doc.doc_type !== 'quote') throw new ApiError(409, 'Only a quote has an answer');
  if (doc.status !== 'issued') throw new ApiError(409, 'Only a quote that has gone out can have an answer');
  if (!['accepted', 'declined', 'expired'].includes(outcome)) throw new ApiError(400, 'The answer is accepted, declined or expired');
  if (outcome === 'declined' && !(reason && String(reason).trim())) throw new ApiError(400, 'Say why they declined — spec, price, freight, timing, competitor');
  await run(
    `INSERT INTO quote_outcomes (document_id, outcome, reason, decided_at, decided_by) VALUES (?, ?, ?, date('now'), ?)
     ON CONFLICT (document_id) DO UPDATE SET outcome = excluded.outcome, reason = excluded.reason, decided_at = excluded.decided_at, decided_by = excluded.decided_by`,
    id, outcome, reason ? String(reason).trim() : null, userId ?? null
  );
  if (outcome === 'accepted' && doc.linked_type === 'customer' && doc.linked_id) {
    await bumpPipelineStage(doc.linked_id, 'customer');
    await ads.milestone(doc.linked_id, 'quote_accepted', { value: doc.amount });
  }
  return getDocument(id);
}

export async function clearOutcome(id) {
  const doc = await get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new ApiError(404, 'Document not found');
  await run('DELETE FROM quote_outcomes WHERE document_id = ?', id);
  return getDocument(id);
}

export async function voidDocument(id, reason, userId) {
  const doc = await get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new ApiError(404, 'Document not found');
  if (doc.status !== 'issued') throw new ApiError(409, 'Only an issued document can be voided');
  if (doc.doc_type === 'invoice' && doc.linked_type === 'invoice') {
    throw new ApiError(409, 'Void the invoice itself (Invoices → Void) — its document is voided with it');
  }
  if (!(reason && String(reason).trim())) throw new ApiError(400, 'A reason is required to void a document');
  await run(
    `UPDATE documents SET status = 'void', voided_at = datetime('now'), voided_by = ?, void_reason = ? WHERE id = ?`,
    userId, String(reason).trim(), id
  );
  return getDocument(id);
}

/**
 * Resolve a key to its object. Returns null when the index and the bucket
 * disagree — the caller reports that rather than serving an empty file.
 */
export async function readFile(fileKey) {
  const meta = await get(
    'SELECT r2_key, filename, content_type, size, version, document_id FROM document_files WHERE r2_key = ?',
    fileKey
  );
  if (!meta) return null;
  const obj = await store.get(fileKey);
  if (!obj) return null;
  return { ...meta, mime: meta.content_type, body: obj.body };
}

/** A specific version of a document's file. */
export async function readVersion(documentId, version) {
  const meta = await get(
    'SELECT r2_key FROM document_files WHERE document_id = ? AND version = ?',
    documentId, Number(version)
  );
  return meta ? readFile(meta.r2_key) : null;
}

/* ------------------------------------------------------ to the customer */

// The Worker port of server/src/documents.js emailDocument: same rules and
// words. The file comes out of R2 and goes to the mail service as base64.
const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const MAX_EMAIL_BYTES = 15 * 1024 * 1024;
const TYPE_WORDS = { quote: 'quote', invoice: 'invoice', tds: 'data sheet', purchase_order: 'purchase order', sample_dispatch: 'sample dispatch note', letter: 'letter', presentation: 'presentation' };
const EMAILS_SQL = `SELECT e.*, u.full_name AS sent_by_name FROM document_emails e LEFT JOIN users u ON u.id = e.sent_by`;

const cleanAddresses = (list) => [...new Set((Array.isArray(list) ? list : String(list || '').split(/[,;\s]+/))
  .map((a) => String(a).trim().toLowerCase()).filter(Boolean))];

// Replies to a customer email reach the sender only when the address on
// their profile is on the company's domain (the brand's company email says
// which). Anything else — a personal address, or one typed in by someone who
// should not catch a customer's replies — is passed over for the company
// address (WP-2).
async function senderOf(user) {
  const [profile, brand] = await Promise.all([
    get('SELECT email FROM user_profiles WHERE user_id = ?', user.id),
    loadActiveBrand(),
  ]);
  const name = String(user.full_name || user.username).replace(/\s*\([^)]*\)/g, '').trim() || user.username;
  // A company email that is not a plain address (a typo on Settings → Brand)
  // is never sent as a header: better no Reply-To than one the mail service refuses.
  const brandEmail = String(brand.company?.email || '').trim().toLowerCase();
  const companyEmail = EMAIL_RE.test(brandEmail) ? brandEmail : '';
  const domain = companyEmail.split('@')[1] || '';
  const own = String(profile?.email || '').trim().toLowerCase();
  const onDomain = !!own && !!domain && own.endsWith(`@${domain}`);
  return {
    name: `${name} at AragoCor Minerals`,
    email: own || null,
    replyTo: onDomain ? own : (companyEmail || null),
    replyToIsOwn: onDomain,
  };
}

// What may go to a customer from the company's address: what the system
// generated. A file someone uploaded is not the company's paperwork (WP-2).
const EMAILABLE = ['quote', 'invoice', 'tds'];

function attachmentName(doc, file) {
  const ext = (String(file.filename).match(/\.([a-z0-9]{2,5})$/i) || [])[1] || (file.content_type === 'application/pdf' ? 'pdf' : 'bin');
  const base = doc.doc_number || String(file.filename).replace(/\.[^.]+$/, '') || `document-${doc.id}`;
  return `${base}.${ext}`.replace(/[^\w.\- ]+/g, '-');
}

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function listEmails(documentId) {
  return (await all(`${EMAILS_SQL} WHERE e.document_id = ? ORDER BY e.id DESC`, documentId)).map((e) => ({
    ...e, to_emails: JSON.parse(e.to_emails), cc_emails: e.cc_emails ? JSON.parse(e.cc_emails) : [],
  }));
}

export async function emailContext(id, user) {
  const doc = await getDocument(id);
  const recipients = [];
  const [contacts, company, files, sender, key, history] = await Promise.all([
    doc.customer_id ? all(`SELECT name, title, email FROM contacts WHERE customer_id = ? AND email IS NOT NULL AND email != '' ORDER BY name`, doc.customer_id) : [],
    doc.customer_id ? get('SELECT name, contact_name, email FROM customers WHERE id = ?', doc.customer_id) : null,
    listFiles(id),
    senderOf(user),
    keyValue('resend_api_key'),
    listEmails(id),
  ]);
  for (const p of contacts) recipients.push({ name: p.name, title: p.title, email: p.email });
  if (company?.email && !recipients.some((r) => r.email.toLowerCase() === company.email.toLowerCase())) recipients.push({ name: company.contact_name || null, company: company.name, email: company.email });
  const file = files[0];
  return {
    recipients, sender, mail_ready: !!key,
    file: file ? { filename: attachmentName(doc, file), size: file.size, version: file.version } : null,
    history,
  };
}

export async function emailDocument(id, body, user) {
  const doc = await getDocument(id);
  if (doc.status !== 'issued') {
    throw new ApiError(409, doc.status === 'void' ? 'A voided document does not go to customers' : 'Only an issued document goes to a customer — issue it first');
  }
  if (!EMAILABLE.includes(doc.doc_type)) throw new ApiError(409, 'Only documents the system generated can be emailed from here');
  if (doc.doc_type === 'invoice' && doc.linked_type === 'invoice' && doc.linked_id) {
    const inv = await get('SELECT status FROM invoices WHERE id = ?', doc.linked_id);
    if (!inv || inv.status === 'void') throw new ApiError(409, 'This invoice is void — nothing goes to the customer');
  }
  const to = cleanAddresses(body.to);
  if (!to.length) throw new ApiError(400, 'Who is it going to? Add at least one email address');
  if (to.length > 10) throw new ApiError(400, 'Ten addresses at most');
  const wrong = to.find((a) => !EMAIL_RE.test(a));
  if (wrong) throw new ApiError(400, `“${wrong}” is not an email address`);
  const subject = String(body.subject || '').trim().slice(0, 200);
  const message = String(body.message || '').trim().slice(0, 10000);
  if (!subject) throw new ApiError(400, 'Give it a subject');
  if (!message) throw new ApiError(400, 'Write a line to go with it');
  if (!(await keyValue('resend_api_key'))) {
    throw new ApiError(409, 'Mail is not connected yet — an admin adds the Resend key on Settings → Notify. Until then, download the file and attach it to your own email.');
  }
  const [latest] = await listFiles(id);
  if (!latest) throw new ApiError(409, 'This document has no file to send');
  const file = await readFile(latest.r2_key);
  if (!file) throw new ApiError(409, 'The stored file could not be read — try downloading it');
  const bytes = new Uint8Array(await new Response(file.body).arrayBuffer());
  if (bytes.length > MAX_EMAIL_BYTES) throw new ApiError(413, 'The file is too large to email — send a download link instead');

  const sender = await senderOf(user);
  // A copy to the sender only at a company address: an outside address in the
  // headers is what the Reply-To rule keeps out.
  const cc = body.cc_me && sender.replyToIsOwn && !to.includes(sender.replyTo) ? [sender.replyTo] : [];
  // Finance's blind copy of every customer send, when Settings → Notify names one.
  const finance = String((await setting('document_email_bcc')) || '').trim().toLowerCase();
  const bcc = finance && !to.includes(finance) && !cc.includes(finance) ? [finance] : [];
  const result = await sendMail({
    to, cc, bcc, subject, text: message, fromName: sender.name, replyTo: sender.replyTo || undefined,
    attachments: [{ filename: attachmentName(doc, latest), content: toBase64(bytes) }],
  });
  const sent = result.status === 'sent';
  const r = await run(
    `INSERT INTO document_emails (document_id, to_emails, cc_emails, subject, message, file_version, status, error, sent_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, JSON.stringify(to), cc.length ? JSON.stringify(cc) : null, subject, message, latest.version, sent ? 'sent' : 'failed', result.error ?? null, user.id
  );
  // The send log above holds it: a refusal of the mail service's, often one
  // address, not a fault of the server's to raise as "Something failed".
  if (!sent) throw Object.assign(new ApiError(502, `The mail service did not take it, so nothing went: ${result.error || 'no reason given'}`), { recordedElsewhere: true });
  if (doc.customer_id) {
    await addActivity(doc.customer_id, {
      kind: 'email', summary: `Emailed ${TYPE_WORDS[doc.doc_type] || 'document'} ${doc.doc_number || doc.title} to ${to.join(', ')} — “${subject}”`,
    }, user.id);
  }
  const made = await get(`${EMAILS_SQL} WHERE e.id = ?`, Number(r.lastInsertRowid));
  return { ...made, to_emails: to, cc_emails: cc };
}
