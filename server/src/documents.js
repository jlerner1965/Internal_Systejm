// The document register: creation, approval, issue, void, reissue.
//
// Three rules from the spec are load-bearing here and are enforced in this
// file rather than trusted to callers:
//
//   * A number is allocated at ISSUE, never at draft (§3.1), so abandoned
//     drafts don't burn numbers.
//   * Documents are voided, never deleted (§7) — the register is the audit
//     trail and it has to survive questions asked two years later.
//   * Every document pins the brand_version it was generated under (§3), so a
//     reissue reproduces the letterhead of its own date.
//
// Approval reuses the expense approval matrix (policy §4) rather than defining
// a second one: same thresholds, same no-self-approval rule, same one-vote-per-
// approver rule. Only the storage is separate, because a document is not an
// expense.

const { get, all, run, tx } = require('./db');
const { allocateDocNumber } = require('./doc-numbering');
const { today } = require('./validate');
const { loadActiveBrand } = require('./brand');
const svc = require('./services');
const store = require('./vault-store');

class DocError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const DOC_TYPES = [
  'invoice', 'quote', 'purchase_order', 'sample_dispatch',
  'tds', 'presentation', 'letter', 'uploaded',
];

// Types whose issue waits for a review vote. Only the technical data sheet:
// it carries lab claims, so someone other than its author reads it first.
// A quote or an invoice is signed off by the manager who issues it — anyone
// may draft one, only a manager may issue — and by nothing else; the amount
// is still worked out on the server so the document shows what it commits to.
const APPROVAL_GATED = ['tds'];

/** What it takes to issue this document. */
function requirementFor(doc) {
  if (!APPROVAL_GATED.includes(doc.doc_type)) return { count: 0, minAdmin: 0 };
  return { count: 1, minAdmin: 0 };
}

function approvalState(doc) {
  const requirement = requirementFor(doc);
  const approvals = all(
    `SELECT da.decision, da.comment, da.created_at, u.full_name AS approver, u.role AS approver_role
       FROM document_approvals da JOIN users u ON u.id = da.approver_id
      WHERE da.document_id = ? ORDER BY da.id`,
    doc.id
  );
  const approved = approvals.filter((a) => a.decision === 'approved');
  return {
    requirement,
    approvals,
    approvedCount: approved.length,
    adminApprovedCount: approved.filter((a) => a.approver_role === 'admin').length,
    satisfied:
      approved.length >= requirement.count &&
      approved.filter((a) => a.approver_role === 'admin').length >= requirement.minAdmin,
  };
}

/* ------------------------------------------------------------------ reading */

/**
 * The register has to say who each document is FOR, and a document reaches its
 * customer by a different road depending on what it is linked to: an invoice
 * and an order carry a customer_id, a sample carries one too, a customer
 * document is the customer. Resolving that here keeps the browsing UI from
 * having to fetch six other endpoints to label one row.
 *
 * `source` is the human reference for the linked record — the invoice number,
 * the order number, the sample number — so the register can point back at
 * whatever the document came from.
 */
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
         (SELECT COALESCE(c.doc_number, conv_inv.invoice_number) FROM documents c
            LEFT JOIN invoices conv_inv ON c.linked_type = 'invoice' AND conv_inv.id = c.linked_id
           WHERE c.source_document_id = d.id AND c.status != 'void' LIMIT 1) AS converted_to_number,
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

function listDocuments(filters = {}) {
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
  // Dates filter on the issue date where there is one: for an issued document
  // that is the date anyone would look for, not the day the draft was started.
  if (filters.from) { clauses.push('date(COALESCE(d.issued_at, d.created_at)) >= date(?)'); params.push(filters.from); }
  if (filters.to) { clauses.push('date(COALESCE(d.issued_at, d.created_at)) <= date(?)'); params.push(filters.to); }
  if (filters.q) {
    clauses.push(`(d.doc_number LIKE ? OR d.title LIKE ? OR COALESCE(ci.name, co.name, cs.name, cc.name) LIKE ?)`);
    const like = `%${String(filters.q).trim()}%`;
    params.push(like, like, like);
  }
  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  return all(`${LIST_SQL}${where} ORDER BY d.id DESC`, ...params);
}

function getDocument(id) {
  const doc = get(`${LIST_SQL} WHERE d.id = ?`, id);
  if (!doc) throw new DocError(404, 'Document not found');
  return {
    ...doc,
    payload: parsePayload(doc.payload_json),
    ...approvalState(doc),
    revisions: all(
      `SELECT r.revision_no, r.file_key, r.note, r.created_at, u.full_name AS created_by_name
         FROM document_revisions r JOIN users u ON u.id = r.created_by
        WHERE r.document_id = ? ORDER BY r.revision_no`,
      id
    ),
  };
}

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

/* ------------------------------------------------------------------ writing */

/**
 * Register a document as a draft. No number is allocated here — that is the
 * whole point of allocating at issue.
 *
 * brand_version is pinned now, at generation, so the PDF the user previews and
 * the PDF a reissue produces are the same letterhead.
 */
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * What a gated document commits to decides how many approvals it needs, so it
 * is worked out here, never taken from the request: an invoice's from its
 * lines in Sales, a quotation's (or purchase order's) from its own priced lines
 * plus freight. Those payloads are rewritten with the same figures, so the
 * document shows exactly the total it is approved for. A data sheet commits to
 * no money at all.
 */
function priceDocument(input) {
  if (input.doc_type === 'invoice') {
    if (input.linked_type !== 'invoice' || !input.linked_id) {
      throw new DocError(400, 'An invoice document must be linked to the invoice it renders');
    }
    const row = get(
      `SELECT (SELECT IFNULL(SUM(quantity * unit_price), 0) FROM invoice_items WHERE invoice_id = i.id) AS total
         FROM invoices i WHERE i.id = ?`,
      input.linked_id
    );
    if (!row) throw new DocError(400, 'That invoice does not exist');
    return { amount: round2(row.total), payload: input.payload };
  }
  if (input.doc_type === 'quote' || input.doc_type === 'purchase_order') {
    const p = input.payload || {};
    const lines = Array.isArray(p.lines) ? p.lines : [];
    if (!lines.length) throw new DocError(400, 'Add at least one priced line');
    const priced = lines.map((l) => {
      const quantity = Number(l.quantity);
      const unitPrice = Number(l.unitPrice);
      if (!(quantity > 0) || !(unitPrice >= 0) || !Number.isFinite(quantity * unitPrice)) {
        throw new DocError(400, 'Every line needs a quantity above 0 and a price of 0 or more');
      }
      return { ...l, quantity, unitPrice, amount: round2(quantity * unitPrice) };
    });
    const freight = p.freight === undefined || p.freight === null || p.freight === '' ? undefined : Number(p.freight);
    if (freight !== undefined && !(freight >= 0)) throw new DocError(400, 'Freight must be a number of 0 or more');
    const subtotal = round2(priced.reduce((a, l) => a + l.amount, 0));
    const total = round2(subtotal + (freight || 0));
    return { amount: total, payload: { ...p, lines: priced, subtotal, freight, total } };
  }
  if (input.doc_type === 'tds') return { amount: null, payload: input.payload };
  return { amount: input.amount ?? null, payload: input.payload };
}

function createDocument(input, userId) {
  if (!DOC_TYPES.includes(input.doc_type)) {
    throw new DocError(400, `Unknown document type "${input.doc_type}"`);
  }
  if (!input.title || !String(input.title).trim()) {
    throw new DocError(400, 'A document title is required');
  }
  const { amount, payload } = priceDocument(input);
  const brand = loadActiveBrand();
  const r = run(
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

// Moves a draft into the approval queue. A document whose tier needs nobody
// skips the queue entirely and is issuable straight away.
function submitDocument(id) {
  const doc = get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new DocError(404, 'Document not found');
  if (doc.status !== 'draft') throw new DocError(409, `Document is already ${doc.status}`);
  const { requirement } = approvalState(doc);
  if (requirement.count === 0) return getDocument(id);
  run(`UPDATE documents SET status = 'pending_approval' WHERE id = ?`, id);
  return getDocument(id);
}

function decideDocument(id, approver, decision, comment) {
  const doc = get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new DocError(404, 'Document not found');
  if (doc.status !== 'pending_approval') {
    throw new DocError(409, `Document is ${doc.status} — only a document awaiting approval can be decided`);
  }
  if (doc.created_by === approver.id) {
    throw new DocError(409, 'You cannot approve a document you created (policy §4)');
  }
  if (get('SELECT id FROM document_approvals WHERE document_id = ? AND approver_id = ?', id, approver.id)) {
    throw new DocError(409, 'You have already reviewed this document');
  }
  if (decision === 'rejected' && !(comment && String(comment).trim())) {
    throw new DocError(400, 'A brief explanation is required when rejecting (policy §6)');
  }
  run(
    'INSERT INTO document_approvals (document_id, approver_id, decision, comment) VALUES (?, ?, ?, ?)',
    id, approver.id, decision, comment ? String(comment).trim() : null
  );
  // A rejection returns the document to draft rather than killing it: the
  // creator fixes the figure and resubmits, and the vote stays in the history.
  if (decision === 'rejected') {
    run(`UPDATE documents SET status = 'draft' WHERE id = ?`, id);
  }
  return getDocument(id);
}

/**
 * The number a document takes at issue.
 *
 * An invoice carries the number its invoice record already has. The Sales
 * module minted it when the invoice was raised, the customer has seen it, and
 * a second identifier for the same invoice helps nobody. Everything else
 * allocates from the register's own sequence.
 */
function numberFor(doc) {
  if (doc.doc_type === 'invoice') {
    if (doc.linked_type !== 'invoice' || !doc.linked_id) {
      throw new DocError(409, 'An invoice document must be linked to the invoice it renders');
    }
    const invoice = get('SELECT invoice_number FROM invoices WHERE id = ?', doc.linked_id);
    if (!invoice) throw new DocError(409, 'The linked invoice no longer exists');
    return invoice.invoice_number;
  }
  if (doc.doc_type === 'uploaded') return null; // vault files carry no number
  return allocateDocNumber(doc.doc_type, { siteCode: doc.site_code });
}

/**
 * Allocate the number, store the file, mark the document issued — atomically,
 * so a failure part-way cannot leave a number burned on an unissued document.
 */
/** Refuses unless the document may be issued now. */
function assertIssuable(doc) {
  if (!doc) throw new DocError(404, 'Document not found');
  if (doc.status === 'issued') throw new DocError(409, 'Document is already issued');
  if (doc.status === 'void') throw new DocError(409, 'A void document cannot be issued');
  const state = approvalState(doc);
  if (!state.satisfied) {
    const need = state.requirement;
    throw new DocError(
      409,
      `This document needs ${need.count} approval${need.count === 1 ? '' : 's'}` +
      (need.minAdmin ? `, at least ${need.minAdmin} from an executive` : '') +
      ` — it has ${state.approvedCount}`
    );
  }
}

/**
 * The number a document will be issued under, given out just before its PDF
 * is rendered so the file carries it — a quote or data sheet rendered first
 * would print its draft placeholder. Asking again returns the same number, so
 * a retried issue burns nothing; only an issue abandoned after this call
 * leaves a gap. Invoice documents already know theirs: the invoice's own.
 */
function reserveNumber(id) {
  return tx(() => {
    const doc = get('SELECT * FROM documents WHERE id = ?', id);
    assertIssuable(doc);
    if (!doc.doc_number) {
      const docNumber = numberFor(doc);
      if (docNumber) run('UPDATE documents SET doc_number = ? WHERE id = ? AND doc_number IS NULL', docNumber, id);
    }
    return getDocument(id);
  });
}

function issueDocument(id, file, userId) {
  return tx(() => {
    const doc = get('SELECT * FROM documents WHERE id = ?', id);
    assertIssuable(doc);

    const docNumber = doc.doc_number || numberFor(doc);
    const fileKey = storeFile(doc.id, file, { userId });
    run(
      `UPDATE documents
          SET doc_number = ?, status = 'issued', issued_at = datetime('now'),
              file_key = ?, file_format = ?, file_size = ?
        WHERE id = ?`,
      docNumber, fileKey, file.format, file.bytes.length, id
    );
    return getDocument(id);
  });
}

/* -------------------------------------------------------------- the vault */

/** The next version number for a document's file. Versions never rewind. */
function nextVersion(documentId) {
  return ((get('SELECT MAX(version) AS v FROM document_files WHERE document_id = ?', documentId)?.v) || 0) + 1;
}

/**
 * Put a file in the store and index it.
 *
 * The bytes go to object storage; D1 keeps only the record of what is there.
 * Each call is a new version with its own key — a superseded version keeps its
 * object, so a link to version 2 still returns version 2 after version 3 lands.
 *
 * The write order matters: bytes first, then the index. An object with no index
 * row is unreferenced clutter; an index row with no object is a broken
 * download, which is worse.
 */
function storeFile(documentId, file, opts = {}) {
  const version = opts.version ?? nextVersion(documentId);
  const key = store.objectKey(documentId, version, file.format);
  store.put(key, file.bytes, { contentType: file.mime, filename: file.filename });
  run(
    `INSERT INTO document_files
       (document_id, version, r2_key, filename, content_type, size, note, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    documentId, version, key,
    file.filename || `${documentId}-v${version}.${file.format}`,
    file.mime, file.bytes.length, opts.note ?? null, opts.userId ?? null
  );
  return key;
}

/** Every version of a document's file, newest first. */
function listFiles(documentId) {
  return all(
    `SELECT f.id, f.version, f.r2_key, f.filename, f.content_type, f.size, f.note,
            f.uploaded_at, u.full_name AS uploaded_by_name
       FROM document_files f
       LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE f.document_id = ? ORDER BY f.version DESC`,
    documentId
  );
}

/**
 * Resolve a key to bytes. Returns null when the index and the store disagree —
 * the caller reports that rather than serving an empty file.
 */
function readFile(fileKey) {
  const meta = get(
    'SELECT r2_key, filename, content_type, size, version, document_id FROM document_files WHERE r2_key = ?',
    fileKey
  );
  if (!meta) return null;
  const obj = store.get(fileKey);
  if (!obj) return null;
  return { ...meta, mime: meta.content_type, data: obj.bytes };
}

/** A specific version of a document's file. */
function readVersion(documentId, version) {
  const meta = get(
    'SELECT r2_key FROM document_files WHERE document_id = ? AND version = ?',
    documentId, Number(version)
  );
  return meta ? readFile(meta.r2_key) : null;
}

/**
 * Put a file that this system did not generate into the register — a lab COA,
 * the OMRI listing, a signed contract. The point of the vault is that there is
 * one place to look for any AragoCor document, not two.
 *
 * It lands issued and unnumbered: nothing was drafted or approved, and the
 * register's sequences belong to documents this system produced. It can still
 * be voided, because the register is the audit trail either way.
 */
function uploadDocument(input, file, userId) {
  if (!input.title || !String(input.title).trim()) {
    throw new DocError(400, 'A title is required so the file can be found again');
  }
  return tx(() => {
    const brand = loadActiveBrand();
    const r = run(
      `INSERT INTO documents
         (doc_type, title, linked_type, linked_id, site_code, brand_version,
          template_version, status, file_format, file_size, created_by, issued_at)
       VALUES ('uploaded', ?, ?, ?, ?, ?, 1, 'issued', ?, ?, ?, datetime('now'))`,
      String(input.title).trim(),
      input.linked_type ?? null, input.linked_id ?? null, input.site_code ?? null,
      brand.version, file.format, file.bytes.length, userId
    );
    const id = Number(r.lastInsertRowid);
    const fileKey = storeFile(id, file, { userId });
    run('UPDATE documents SET file_key = ? WHERE id = ?', fileKey, id);
    return getDocument(id);
  });
}

/**
 * A reissue keeps the original number. It records a revision and replaces the
 * current file; the number a customer already has stays the number.
 */
function reviseDocument(id, file, note, userId) {
  return tx(() => {
    const doc = get('SELECT * FROM documents WHERE id = ?', id);
    if (!doc) throw new DocError(404, 'Document not found');
    if (doc.status !== 'issued') throw new DocError(409, 'Only an issued document can be reissued');

    const nextNo = (get('SELECT MAX(revision_no) AS n FROM document_revisions WHERE document_id = ?', id).n || 1) + 1;
    const fileKey = storeFile(id, file, { note, userId });
    run(
      `INSERT INTO document_revisions (document_id, revision_no, file_key, note, created_by)
       VALUES (?, ?, ?, ?, ?)`,
      id, nextNo, fileKey, note ? String(note).trim() : null, userId
    );
    run('UPDATE documents SET file_key = ?, file_size = ? WHERE id = ?', fileKey, file.bytes.length, id);
    return getDocument(id);
  });
}

/**
 * Turn an accepted quote into a real invoice.
 *
 * A quote is only a document: it commits to nothing, moves no stock and takes
 * no payment, so its lines live in the document's own payload. Accepting one is
 * what makes it real, and that means an actual `invoices` row with its own
 * number, so payments and the receivables ledger work exactly as they do for
 * any other invoice. The quote is left alone — it was sent to a customer, and
 * the register is the audit trail — and the two rows are linked.
 *
 * Returns the new invoice and the invoice DOCUMENT drafted against it, ready to
 * be previewed, approved and issued through the ordinary path.
 */
function convertQuoteToInvoice(id, opts, userId) {
  const quote = get('SELECT * FROM documents WHERE id = ?', id);
  if (!quote) throw new DocError(404, 'Document not found');
  if (quote.doc_type !== 'quote') throw new DocError(409, 'Only a quote can be converted to an invoice');
  if (quote.status !== 'issued') {
    throw new DocError(409, 'Only an issued quote can be converted — a customer cannot accept a draft');
  }
  const existing = get(
    `SELECT id, doc_number FROM documents WHERE source_document_id = ? AND doc_type = 'invoice' AND status != 'void'`,
    id
  );
  if (existing) {
    throw new DocError(409, `This quote has already been converted (document ${existing.doc_number || existing.id})`);
  }

  const payload = parsePayload(quote.payload_json);
  if (!payload || !Array.isArray(payload.lines) || payload.lines.length === 0) {
    throw new DocError(409, 'This quote has no line items to carry across');
  }
  const customerId = payload.customerId;
  if (!customerId || !get('SELECT id FROM customers WHERE id = ?', customerId)) {
    throw new DocError(409, 'The quote is not linked to a customer that still exists');
  }

  const issueDate = opts.issue_date || today();
  const dueDate = opts.due_date || null;
  const siteCode = quote.site_code || 'CA-STK-01';

  return tx(() => {
    // The invoice takes its number from the Sales module, the same way every
    // other invoice does — the register does not mint a second one.
    const number = svc.nextDocNumber('INV', 'invoices', 'invoice_number', issueDate);
    const inv = run(
      `INSERT INTO invoices (invoice_number, customer_id, site_code, issue_date, due_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      number, customerId, siteCode, issueDate, dueDate,
      `Converted from quote ${quote.doc_number || quote.id}`, userId
    );
    const invoiceId = Number(inv.lastInsertRowid);
    for (const l of payload.lines) {
      run(
        'INSERT INTO invoice_items (invoice_id, mineral_id, description, quantity, unit_price) VALUES (?, ?, ?, ?, ?)',
        invoiceId, l.mineralId ?? null, l.description, l.quantity, l.unitPrice
      );
    }

    const doc = createDocument({
      doc_type: 'invoice',
      title: `Invoice ${number} — ${payload.customer?.name ?? 'customer'}`,
      linked_type: 'invoice',
      linked_id: invoiceId,
      site_code: siteCode,
      amount: payload.total,
      source_document_id: quote.id,
    }, userId);
    // An invoice raised from it is the customer's yes.
    run(
      `INSERT INTO quote_outcomes (document_id, outcome, reason, decided_at, decided_by) VALUES (?, 'accepted', NULL, date('now'), ?)
       ON CONFLICT (document_id) DO UPDATE SET outcome = 'accepted', reason = NULL, decided_at = excluded.decided_at, decided_by = excluded.decided_by`,
      quote.id, userId ?? null
    );
    const invoiceCustomer = get('SELECT customer_id FROM invoices WHERE id = ?', invoiceId);
    if (invoiceCustomer) require('./ads').milestone(invoiceCustomer.customer_id, 'quote_accepted', { value: quote.amount });

    return { invoice_id: invoiceId, invoice_number: number, document: doc };
  });
}

/**
 * What the customer said to a quote: accepted, declined (with the reason), or
 * expired. Only an issued quote has an answer; converting it records
 * 'accepted' by itself. Clearing takes the answer back (a slip).
 */
function recordOutcome(id, outcome, reason, userId) {
  const doc = get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new DocError(404, 'Document not found');
  if (doc.doc_type !== 'quote') throw new DocError(409, 'Only a quote has an answer');
  if (doc.status !== 'issued') throw new DocError(409, 'Only a quote that has gone out can have an answer');
  if (!['accepted', 'declined', 'expired'].includes(outcome)) throw new DocError(400, 'The answer is accepted, declined or expired');
  if (outcome === 'declined' && !(reason && String(reason).trim())) throw new DocError(400, 'Say why they declined — spec, price, freight, timing, competitor');
  run(
    `INSERT INTO quote_outcomes (document_id, outcome, reason, decided_at, decided_by) VALUES (?, ?, ?, date('now'), ?)
     ON CONFLICT (document_id) DO UPDATE SET outcome = excluded.outcome, reason = excluded.reason, decided_at = excluded.decided_at, decided_by = excluded.decided_by`,
    id, outcome, reason ? String(reason).trim() : null, userId ?? null
  );
  if (outcome === 'accepted' && doc.linked_type === 'customer' && doc.linked_id) {
    svc.bumpPipelineStage(doc.linked_id, 'customer');
    require('./ads').milestone(doc.linked_id, 'quote_accepted', { value: doc.amount });
  }
  return getDocument(id);
}

function clearOutcome(id) {
  const doc = get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new DocError(404, 'Document not found');
  run('DELETE FROM quote_outcomes WHERE document_id = ?', id);
  return getDocument(id);
}

// Documents are voided, never deleted — the register is the audit trail (§7).
function voidDocument(id, reason, userId) {
  const doc = get('SELECT * FROM documents WHERE id = ?', id);
  if (!doc) throw new DocError(404, 'Document not found');
  if (doc.status !== 'issued') throw new DocError(409, 'Only an issued document can be voided');
  if (!(reason && String(reason).trim())) throw new DocError(400, 'A reason is required to void a document');
  run(
    `UPDATE documents SET status = 'void', voided_at = datetime('now'), voided_by = ?, void_reason = ? WHERE id = ?`,
    userId, String(reason).trim(), id
  );
  return getDocument(id);
}

/* ------------------------------------------------------ to the customer */

// An issued document sent to a customer from here: the file as it was
// issued, from the sender's name at the company's mail address, replies to
// the sender. Each send is kept (document_emails); a sent one is also a line
// on the company's timeline, so everyone sees what went out.
const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const MAX_EMAIL_BYTES = 15 * 1024 * 1024;
const TYPE_WORDS = { quote: 'quote', invoice: 'invoice', tds: 'data sheet', purchase_order: 'purchase order', sample_dispatch: 'sample dispatch note', letter: 'letter', presentation: 'presentation' };
const EMAILS_SQL = `SELECT e.*, u.full_name AS sent_by_name FROM document_emails e LEFT JOIN users u ON u.id = e.sent_by`;

const cleanAddresses = (list) => [...new Set((Array.isArray(list) ? list : String(list || '').split(/[,;\s]+/))
  .map((a) => String(a).trim().toLowerCase()).filter(Boolean))];

/** Who a document goes out from: the person's name at the company, replies to them. */
function senderOf(user) {
  const profile = get('SELECT email FROM user_profiles WHERE user_id = ?', user.id);
  const name = String(user.full_name || user.username).replace(/\s*\([^)]*\)/g, '').trim() || user.username;
  return { name: `${name} at AragoCor Minerals`, email: profile?.email || null };
}

/** The attachment's name: the document number, with the stored file's extension. */
function attachmentName(doc, file) {
  const ext = (String(file.filename).match(/\.([a-z0-9]{2,5})$/i) || [])[1] || (file.content_type === 'application/pdf' ? 'pdf' : 'bin');
  const base = doc.doc_number || String(file.filename).replace(/\.[^.]+$/, '') || `document-${doc.id}`;
  return `${base}.${ext}`.replace(/[^\w.\- ]+/g, '-');
}

function listEmails(documentId) {
  return all(`${EMAILS_SQL} WHERE e.document_id = ? ORDER BY e.id DESC`, documentId).map((e) => ({
    ...e, to_emails: JSON.parse(e.to_emails), cc_emails: e.cc_emails ? JSON.parse(e.cc_emails) : [],
  }));
}

/** What the send form needs: who it can go to, who it comes from, the file, what went before. */
function emailContext(id, user) {
  const doc = getDocument(id);
  const recipients = [];
  if (doc.customer_id) {
    for (const p of all('SELECT name, title, email FROM contacts WHERE customer_id = ? AND email IS NOT NULL AND email != \'\' ORDER BY name', doc.customer_id)) {
      recipients.push({ name: p.name, title: p.title, email: p.email });
    }
    const c = get('SELECT name, contact_name, email FROM customers WHERE id = ?', doc.customer_id);
    // The company's own address: greeted by the contact's name only if there is one.
    if (c?.email && !recipients.some((r) => r.email.toLowerCase() === c.email.toLowerCase())) recipients.push({ name: c.contact_name || null, company: c.name, email: c.email });
  }
  const file = listFiles(id)[0];
  return {
    recipients, sender: senderOf(user), mail_ready: !!require('./keys').keyValue('resend_api_key'),
    file: file ? { filename: attachmentName(doc, file), size: file.size, version: file.version } : null,
    history: listEmails(id),
  };
}

async function emailDocument(id, body, user) {
  const doc = getDocument(id);
  if (doc.status !== 'issued') {
    throw new DocError(409, doc.status === 'void' ? 'A voided document does not go to customers' : 'Only an issued document goes to a customer — issue it first');
  }
  const to = cleanAddresses(body.to);
  if (!to.length) throw new DocError(400, 'Who is it going to? Add at least one email address');
  if (to.length > 10) throw new DocError(400, 'Ten addresses at most');
  const wrong = to.find((a) => !EMAIL_RE.test(a));
  if (wrong) throw new DocError(400, `“${wrong}” is not an email address`);
  const subject = String(body.subject || '').trim().slice(0, 200);
  const message = String(body.message || '').trim().slice(0, 10000);
  if (!subject) throw new DocError(400, 'Give it a subject');
  if (!message) throw new DocError(400, 'Write a line to go with it');
  if (!require('./keys').keyValue('resend_api_key')) {
    throw new DocError(409, 'Mail is not connected yet — a manager adds the Resend key on Settings → Notify. Until then, download the file and attach it to your own email.');
  }
  const latest = listFiles(id)[0];
  if (!latest) throw new DocError(409, 'This document has no file to send');
  const file = readFile(latest.r2_key);
  if (!file) throw new DocError(409, 'The stored file could not be read — try downloading it');
  if (file.data.length > MAX_EMAIL_BYTES) throw new DocError(413, 'The file is too large to email — send a download link instead');

  const sender = senderOf(user);
  const cc = body.cc_me && sender.email && !to.includes(sender.email.toLowerCase()) ? [sender.email] : [];
  const result = await require('./notify').sendMail({
    to, cc, subject, text: message, fromName: sender.name, replyTo: sender.email || undefined,
    attachments: [{ filename: attachmentName(doc, latest), content: Buffer.from(file.data).toString('base64') }],
  });
  const sent = result.status === 'sent';
  const r = run(
    `INSERT INTO document_emails (document_id, to_emails, cc_emails, subject, message, file_version, status, error, sent_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, JSON.stringify(to), cc.length ? JSON.stringify(cc) : null, subject, message, latest.version, sent ? 'sent' : 'failed', result.error ?? null, user.id
  );
  if (!sent) throw new DocError(502, `The mail service did not take it, so nothing went: ${result.error || 'no reason given'}`);
  if (doc.customer_id) {
    require('./leads').addActivity(doc.customer_id, {
      kind: 'email', summary: `Emailed ${TYPE_WORDS[doc.doc_type] || 'document'} ${doc.doc_number || doc.title} to ${to.join(', ')} — “${subject}”`,
    }, user.id);
  }
  return listEmails(id).find((e) => e.id === Number(r.lastInsertRowid));
}

module.exports = {
  DocError, DOC_TYPES, APPROVAL_GATED,
  requirementFor, approvalState,
  listDocuments, getDocument, createDocument, submitDocument, decideDocument, uploadDocument,
  issueDocument, reserveNumber, reviseDocument, voidDocument, convertQuoteToInvoice, recordOutcome, clearOutcome,
  readFile, readVersion, listFiles, storeFile,
  emailContext, emailDocument, listEmails,
};
