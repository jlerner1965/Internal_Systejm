const express = require('express');
const { get, all, run } = require('../db');
const { requireRole } = require('../auth');
const { bad } = require('../validate');

// Documents attached to expenses (receipts, itemized quotes) and invoices
// (customer invoice PDFs, backup). Mirrors worker/src/routes/attachments.js.
const ATTACHMENT_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
// 800 KB, and the client compresses to the same number — see MAX_BYTES in
// client/src/components/Attachments.jsx. If the two ever disagree the
// compressor targets a size the server refuses, which reads to the user as a
// photo that simply will not upload. A test holds them together.
const MAX_BYTES = 800 * 1024;
const MAX_PER_PARENT = 10;
const PARENTS = { expense: 'expenses', invoice: 'invoices' };

const attachments = express.Router();

function loadParent(res, type, id) {
  const table = PARENTS[type];
  if (!table) return bad(res, 'Attachments belong to an expense or an invoice');
  const row = get(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) return bad(res, `Unknown ${type}`);
  return row;
}

// Financial records keep their evidence: no removing documents from an
// approved expense or a paid invoice (policy §9).
const lockedForDeletion = (type, parent) =>
  (type === 'expense' && parent.status === 'approved') ||
  (type === 'invoice' && parent.status === 'paid');

const cleanName = (name) =>
  String(name || 'document').split(/[\\/]/).pop().slice(0, 120) || 'document';

attachments.get('/file/:id', (req, res) => {
  const row = get('SELECT filename, mime, data FROM attachments WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Attachment not found' });
  res.set('Content-Type', row.mime);
  res.set('Content-Disposition', `inline; filename="${row.filename.replace(/"/g, '')}"`);
  res.set('Cache-Control', 'private, max-age=300');
  res.send(Buffer.from(row.data));
});

attachments.get('/:parentType/:parentId', (req, res) => {
  const type = req.params.parentType;
  const id = Number(req.params.parentId);
  if (!loadParent(res, type, id)) return;
  res.json(all(
    `SELECT a.id, a.filename, a.mime, a.size, a.created_at, u.full_name AS uploaded_by_name
     FROM attachments a JOIN users u ON u.id = a.uploaded_by
     WHERE a.parent_type = ? AND a.parent_id = ? ORDER BY a.id`,
    type, id
  ));
});

attachments.post('/:parentType/:parentId', (req, res) => {
  const type = req.params.parentType;
  const id = Number(req.params.parentId);
  if (!loadParent(res, type, id)) return;
  const b = req.body || {};
  if (!ATTACHMENT_MIMES.includes(b.mime)) {
    return bad(res, 'Only photos (JPEG/PNG/WebP) and PDFs can be attached');
  }
  const bytes = Buffer.from(String(b.data_base64 || ''), 'base64');
  if (bytes.length < 1) return bad(res, 'The file is empty');
  if (bytes.length > MAX_BYTES) {
    return bad(res, `File is too large (${Math.round(bytes.length / 1024)} KB — the limit is ${Math.round(MAX_BYTES / 1024)} KB). Photos are compressed automatically; for a large PDF, photograph the pages instead.`);
  }
  const count = get('SELECT COUNT(*) AS c FROM attachments WHERE parent_type = ? AND parent_id = ?', type, id).c;
  if (count >= MAX_PER_PARENT) return bad(res, `No more than ${MAX_PER_PARENT} documents per record`);
  const r = run(
    'INSERT INTO attachments (parent_type, parent_id, filename, mime, size, data, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    type, id, cleanName(b.filename), b.mime, bytes.length, bytes, req.user.id
  );
  const created = get(
    `SELECT a.id, a.filename, a.mime, a.size, a.created_at, u.full_name AS uploaded_by_name
     FROM attachments a JOIN users u ON u.id = a.uploaded_by WHERE a.id = ?`,
    Number(r.lastInsertRowid)
  );
  res.status(201).json(created);
});

attachments.delete('/:id', requireRole('admin'), (req, res) => {
  const row = get('SELECT * FROM attachments WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Attachment not found' });
  const parent = get(`SELECT * FROM ${PARENTS[row.parent_type]} WHERE id = ?`, row.parent_id);
  if (parent && lockedForDeletion(row.parent_type, parent)) {
    return res.status(409).json({ error: 'Documents on approved expenses and paid invoices are part of the audit record and cannot be removed (policy §9)' });
  }
  run('DELETE FROM attachments WHERE id = ?', row.id);
  res.json({ ok: true });
});

module.exports = attachments;
