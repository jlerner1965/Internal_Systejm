// Deleting a record whatever its status — a sample, an order, a shipment, an
// invoice, a quote or any other document (James, 30 Sep 2026). An admin's
// power only; managers keep the narrower deletes they had (a draft or
// cancelled order, a scheduled or cancelled shipment).
//
// Nothing goes without a copy. Before a record is removed, it and everything
// that goes with it — its lines, payments, follow-ups, versions, approvals,
// discussion, the links other records had to it — is written to
// deleted_records as JSON, in the same batch as the removal, so the two
// happen together or not at all. A file held in the database itself (a
// sample's COA, an invoice's attached scan) is copied into R2 under deleted/
// first; files already in R2 (the documents vault) stay where they are. So a
// deletion can always be looked up, and put back by hand if it was a mistake.
//
// Records that point at a deleted one are kept and let go of it: an invoice
// raised from a deleted order, a task about a deleted sample, a document
// filed against a deleted invoice. Its discussion goes with it. Numbers are
// never reused: invoices, samples and expenses already come from a counter,
// and orders and shipments now do too (services.js).
import { get, all, batch, currentEnv, blobBytes } from './db.js';
import { ApiError } from './services.js';

// What a deleted record is called in the log and on screen.
export const KINDS = {
  sample: { table: 'samples', label: 'sample_no', entity: 'sample', noun: 'sample' },
  order: { table: 'orders', label: 'order_number', entity: null, noun: 'order' },
  shipment: { table: 'shipments', label: 'shipment_number', entity: null, noun: 'shipment' },
  invoice: { table: 'invoices', label: 'invoice_number', entity: 'invoice', noun: 'invoice' },
  document: { table: 'documents', label: 'doc_number', entity: 'document', noun: 'document' },
};

// A file kept in a database row goes to R2 before the row goes; the copy's
// key is what the log keeps in place of the bytes.
async function keepBytes(prefix, rows) {
  const out = [];
  if (!rows.length) return out;
  const store = currentEnv().VAULT;
  if (!store) throw new ApiError(503, 'Not deleted: file storage (the VAULT R2 binding) is missing, and its files would be lost');
  for (const { data, ...row } of rows) {
    const key = `deleted/${prefix}/${row.id}-${String(row.filename || 'file').replace(/[^\w.-]+/g, '_')}`;
    await store.put(key, blobBytes(data), { httpMetadata: { contentType: row.mime || 'application/octet-stream' } });
    out.push({ ...row, data_r2_key: key });
  }
  return out;
}

// The discussion, tasks and inbox lines about a record, and what happens to
// each: comments and inbox lines go with it; tasks stay and let go of it.
async function hubOf(entity, id) {
  if (!entity) return { rows: {}, writes: [] };
  const [comments, tasks, inbox] = await Promise.all([
    all('SELECT * FROM comments WHERE entity_type = ? AND entity_id = ?', entity, id),
    all('SELECT * FROM tasks WHERE entity_type = ? AND entity_id = ?', entity, id),
    all('SELECT * FROM inbox_items WHERE entity_type = ? AND entity_id = ?', entity, id),
  ]);
  const writes = [];
  if (comments.length) writes.push({ sql: `DELETE FROM comments WHERE entity_type = ? AND entity_id = ?`, params: [entity, id] });
  if (tasks.length) writes.push({ sql: `UPDATE tasks SET entity_type = NULL, entity_id = NULL WHERE entity_type = ? AND entity_id = ?`, params: [entity, id] });
  if (inbox.length) writes.push({ sql: `DELETE FROM inbox_items WHERE entity_type = ? AND entity_id = ?`, params: [entity, id] });
  return { rows: { comments, tasks_unlinked: tasks, inbox_items: inbox }, writes };
}

// Documents filed against a record keep their place in the register and let
// go of it.
async function linkedDocuments(linkedType, id) {
  const docs = await all('SELECT id, doc_type, doc_number, title, linked_type, linked_id FROM documents WHERE linked_type = ? AND linked_id = ?', linkedType, id);
  return {
    rows: docs,
    writes: docs.length ? [{ sql: 'UPDATE documents SET linked_type = NULL, linked_id = NULL WHERE linked_type = ? AND linked_id = ?', params: [linkedType, id] }] : [],
  };
}

const PLANS = {
  async sample(id) {
    const [docs, followups] = await Promise.all([
      all('SELECT * FROM sample_documents WHERE sample_id = ?', id),
      all('SELECT * FROM sample_followups WHERE sample_id = ?', id),
    ]);
    const hub = await hubOf('sample', id);
    const filed = await linkedDocuments('sample', id);
    return {
      rows: { sample_documents: await keepBytes('sample-documents', docs), sample_followups: followups, documents_unlinked: filed.rows, ...hub.rows },
      // Its COAs and follow-ups go with it (ON DELETE CASCADE).
      writes: [...hub.writes, ...filed.writes, { sql: 'DELETE FROM samples WHERE id = ?', params: [id] }],
    };
  },

  async order(id) {
    const [items, invoices, shipments, samples] = await Promise.all([
      all('SELECT * FROM order_items WHERE order_id = ?', id),
      all('SELECT id, invoice_number FROM invoices WHERE order_id = ?', id),
      all('SELECT id, shipment_number FROM shipments WHERE order_id = ?', id),
      all('SELECT id, sample_no FROM samples WHERE order_id = ?', id),
    ]);
    const filed = await linkedDocuments('sale', id);
    const writes = [];
    // What was raised from it stays, and lets go of it. Stock it moved stays
    // moved: the movements are the warehouse's own record.
    for (const [table, rows] of [['invoices', invoices], ['shipments', shipments], ['samples', samples]]) {
      if (rows.length) writes.push({ sql: `UPDATE ${table} SET order_id = NULL WHERE order_id = ?`, params: [id] });
    }
    writes.push(...filed.writes, { sql: 'DELETE FROM orders WHERE id = ?', params: [id] }); // its items cascade
    return { rows: { order_items: items, invoices_unlinked: invoices, shipments_unlinked: shipments, samples_unlinked: samples, documents_unlinked: filed.rows }, writes };
  },

  async shipment(id) {
    return { rows: {}, writes: [{ sql: 'DELETE FROM shipments WHERE id = ?', params: [id] }] };
  },

  async invoice(id) {
    const [items, payments, attached] = await Promise.all([
      all('SELECT * FROM invoice_items WHERE invoice_id = ?', id),
      all('SELECT * FROM payments WHERE invoice_id = ?', id),
      all(`SELECT * FROM attachments WHERE parent_type = 'invoice' AND parent_id = ?`, id),
    ]);
    const hub = await hubOf('invoice', id);
    const filed = await linkedDocuments('invoice', id);
    const writes = [...hub.writes, ...filed.writes];
    if (attached.length) writes.push({ sql: `DELETE FROM attachments WHERE parent_type = 'invoice' AND parent_id = ?`, params: [id] });
    writes.push({ sql: 'DELETE FROM invoices WHERE id = ?', params: [id] }); // its items and payments cascade
    return {
      rows: { invoice_items: items, payments, attachments: await keepBytes('invoice-attachments', attached), documents_unlinked: filed.rows, ...hub.rows },
      writes,
    };
  },

  async document(id) {
    const [revisions, approvals, files, emails, outcome, shelved, reports, sources, invoices] = await Promise.all([
      all('SELECT * FROM document_revisions WHERE document_id = ?', id),
      all('SELECT * FROM document_approvals WHERE document_id = ?', id),
      all('SELECT * FROM document_files WHERE document_id = ?', id),
      all('SELECT * FROM document_emails WHERE document_id = ?', id),
      all('SELECT * FROM quote_outcomes WHERE document_id = ?', id),
      all('SELECT * FROM asset_files WHERE document_id = ?', id),
      all('SELECT id, month FROM web_reports WHERE document_id = ?', id),
      all('SELECT id, doc_number FROM documents WHERE source_document_id = ?', id),
      all('SELECT id, invoice_number FROM invoices WHERE quote_document_id = ?', id),
    ]);
    const hub = await hubOf('document', id);
    const writes = [...hub.writes];
    // Its file stays on the Assets shelf's list no longer; the file itself,
    // every version, stays in R2 (document_files, kept in the log, says where).
    if (shelved.length) writes.push({ sql: 'DELETE FROM asset_files WHERE document_id = ?', params: [id] });
    if (reports.length) writes.push({ sql: 'UPDATE web_reports SET document_id = NULL WHERE document_id = ?', params: [id] });
    if (sources.length) writes.push({ sql: 'UPDATE documents SET source_document_id = NULL WHERE source_document_id = ?', params: [id] });
    if (invoices.length) writes.push({ sql: 'UPDATE invoices SET quote_document_id = NULL WHERE quote_document_id = ?', params: [id] });
    writes.push({ sql: 'DELETE FROM documents WHERE id = ?', params: [id] }); // revisions, approvals, files, emails, outcome cascade
    return {
      rows: {
        document_revisions: revisions, document_approvals: approvals, document_files: files, document_emails: emails, quote_outcomes: outcome,
        asset_files: shelved, web_reports_unlinked: reports, documents_unlinked: sources, invoices_unlinked: invoices, ...hub.rows,
      },
      writes,
    };
  },
};

/**
 * Deletes one record of `kind` and everything that goes with it, after
 * writing it all to deleted_records. Returns the log entry's id and label.
 */
export async function remove(kind, id, userId, reason) {
  const k = KINDS[kind];
  if (!k) throw new ApiError(400, 'Nothing of that kind can be deleted');
  const record = await get(`SELECT * FROM ${k.table} WHERE id = ?`, id);
  if (!record) throw new ApiError(404, `That ${k.noun} is not there (deleted already?)`);
  const plan = await PLANS[kind](id);
  const label = record[k.label] || record.title || `${k.noun} ${id}`;
  const snapshot = JSON.stringify({ [k.table]: record, ...Object.fromEntries(Object.entries(plan.rows).filter(([, v]) => v.length)) });
  const [logged] = await batch([
    {
      sql: `INSERT INTO deleted_records (kind, record_id, label, status, reason, snapshot, deleted_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [kind, id, label, record.status ?? null, reason ? String(reason).trim().slice(0, 500) || null : null, snapshot, userId ?? null],
    },
    ...plan.writes,
  ]);
  return { id: logged?.meta?.last_row_id ?? null, label };
}

/** The log, newest first, without the snapshots (they can be large). */
export const recent = (limit = 200) => all(
  `SELECT d.id, d.kind, d.record_id, d.label, d.status, d.reason, d.deleted_at, u.full_name AS deleted_by_name
     FROM deleted_records d LEFT JOIN users u ON u.id = d.deleted_by ORDER BY d.id DESC LIMIT ?`, limit
);
