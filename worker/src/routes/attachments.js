import { Hono } from 'hono';
import { get, all, run, blobBytes } from '../db.js';
import { requireRole, ROLE_RANK } from '../auth.js';
import { badReq, readBody } from '../validate.js';

// Documents attached to expenses (receipts, itemized quotes) and invoices
// (customer invoice PDFs, backup). Files live as blobs in the same D1
// database — capped small, with images downscaled client-side — so policy §5
// evidence sits next to the record it supports and is covered by D1's
// point-in-time recovery. Excluded from the JSON backup export by design.
export const ATTACHMENT_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
// 800 KB, and the client compresses to the same number — see MAX_BYTES in
// client/src/components/Attachments.jsx. If the two ever disagree the
// compressor targets a size the server refuses, which reads to the user as a
// photo that simply will not upload. A test holds them together.
export const MAX_BYTES = 800 * 1024;
const MAX_PER_PARENT = 10;
const PARENTS = { expense: 'expenses', invoice: 'invoices' };

async function loadParent(type, id) {
  const table = PARENTS[type];
  if (!table) throw badReq('Attachments belong to an expense or an invoice');
  const row = await get(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) throw badReq(`Unknown ${type}`);
  return row;
}

// Financial records keep their evidence: no removing documents from an
// approved expense or a paid invoice (policy §9).
function lockedForDeletion(type, parent) {
  return (type === 'expense' && parent.status === 'approved') ||
         (type === 'invoice' && parent.status === 'paid');
}

function decodeBase64(b64) {
  let bin;
  try {
    bin = atob(String(b64));
  } catch {
    throw badReq('File data is not valid base64');
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

const cleanName = (name) =>
  String(name || 'document').split(/[\\/]/).pop().slice(0, 120) || 'document';

const attachments = new Hono();

attachments.get('/file/:id', async (c) => {
  const row = await get('SELECT filename, mime, data FROM attachments WHERE id = ?', Number(c.req.param('id')));
  if (!row) return c.json({ error: 'Attachment not found' }, 404);
  return new Response(blobBytes(row.data), {
    headers: {
      'Content-Type': row.mime,
      'Content-Disposition': `inline; filename="${row.filename.replace(/"/g, '')}"`,
      'Cache-Control': 'private, max-age=300',
    },
  });
});

attachments.get('/:parentType/:parentId', async (c) => {
  const type = c.req.param('parentType');
  const id = Number(c.req.param('parentId'));
  await loadParent(type, id);
  return c.json(await all(
    `SELECT a.id, a.filename, a.mime, a.size, a.created_at, u.full_name AS uploaded_by_name
     FROM attachments a JOIN users u ON u.id = a.uploaded_by
     WHERE a.parent_type = ? AND a.parent_id = ? ORDER BY a.id`,
    type, id
  ));
});

attachments.post('/:parentType/:parentId', async (c) => {
  const type = c.req.param('parentType');
  const id = Number(c.req.param('parentId'));
  const parent = await loadParent(type, id);
  const user = c.get('user');
  // Staff attach receipts to their own expenses; what sits on an invoice is a
  // manager's to file (WP-2).
  if (ROLE_RANK[user.role] < ROLE_RANK.manager) {
    if (type === 'invoice') return c.json({ error: 'Only a manager attaches files to an invoice' }, 403);
    if (parent.submitted_by !== user.id) return c.json({ error: 'You can attach files only to your own expenses' }, 403);
  }
  const b = await readBody(c);
  if (!ATTACHMENT_MIMES.includes(b.mime)) {
    throw badReq('Only photos (JPEG/PNG/WebP) and PDFs can be attached');
  }
  const bytes = decodeBase64(b.data_base64);
  if (bytes.length < 1) throw badReq('The file is empty');
  if (bytes.length > MAX_BYTES) {
    throw badReq(`File is too large (${Math.round(bytes.length / 1024)} KB — the limit is ${Math.round(MAX_BYTES / 1024)} KB). Photos are compressed automatically; for a large PDF, photograph the pages instead.`);
  }
  const count = (await get('SELECT COUNT(*) AS c FROM attachments WHERE parent_type = ? AND parent_id = ?', type, id)).c;
  if (count >= MAX_PER_PARENT) throw badReq(`No more than ${MAX_PER_PARENT} documents per record`);
  const r = await run(
    'INSERT INTO attachments (parent_type, parent_id, filename, mime, size, data, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    type, id, cleanName(b.filename), b.mime, bytes.length, bytes, c.get('user').id
  );
  const created = await get(
    `SELECT a.id, a.filename, a.mime, a.size, a.created_at, u.full_name AS uploaded_by_name
     FROM attachments a JOIN users u ON u.id = a.uploaded_by WHERE a.id = ?`,
    Number(r.lastInsertRowid)
  );
  return c.json(created, 201);
});

attachments.delete('/:id', requireRole('admin'), async (c) => {
  const row = await get('SELECT * FROM attachments WHERE id = ?', Number(c.req.param('id')));
  if (!row) return c.json({ error: 'Attachment not found' }, 404);
  const parent = await get(`SELECT * FROM ${PARENTS[row.parent_type]} WHERE id = ?`, row.parent_id);
  if (parent && lockedForDeletion(row.parent_type, parent)) {
    return c.json({ error: 'Documents on approved expenses and paid invoices are part of the audit record and cannot be removed (policy §9)' }, 409);
  }
  await run('DELETE FROM attachments WHERE id = ?', row.id);
  return c.json({ ok: true });
});

export default attachments;
