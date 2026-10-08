// Files that come with the code. When James sends a package of files for the
// system, a session cannot upload them (it never writes to the live system
// except through a merge), so they ride in the Worker and the hourly job puts
// each on its Assets shelf, through the same vault path as Assets → Add file:
// an uploaded document, versioned, in the nightly backup and the off-site copy,
// and open from Documents too.
//
// Each file goes in once. A settings row (vault_import:<key>) says it has, so a
// file the team later renames, replaces, takes off the shelf or deletes is
// never put back. Its first version carries a note saying it came with the
// code, which Documents shows beside the admin named as adding it, and which
// tells this job its own upload from one made by hand: if the Worker stopped
// after the upload and before the shelf, the next hour shelves it. A file
// someone already added by hand (the same name and size) is left as it is,
// on a shelf or not, and counted as done.
import { get, all, batch } from './db.js';
import * as docs from './documents.js';
import { sqlNow } from './validate.js';
import Q4_2026_MARKETING from './vault-imports/q4-2026-marketing.js';

export const IMPORTS = [...Q4_2026_MARKETING];
const mark = (f) => `vault_import:${f.key}`;
const noteOf = (f) => `Sent with the code, not added by a person (${f.key})`;

async function waiting() {
  if (!IMPORTS.length) return [];
  const done = new Set((await all(
    `SELECT key FROM settings WHERE key IN (${IMPORTS.map(() => '?').join(', ')})`,
    ...IMPORTS.map(mark)
  )).map((r) => r.key));
  return IMPORTS.filter((f) => !done.has(mark(f)));
}

export async function hasWaiting() {
  try {
    return (await waiting()).length > 0;
  } catch {
    return false;
  }
}

const bytesOf = (b64) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));

// One an hour: a file is about a dozen queries, and the hour's other jobs
// already take most of the smoke test's guard of 45.
export async function copyWaiting(limit = 1) {
  const queue = await waiting();
  if (!queue.length) return 'nothing waiting';
  const files = queue.slice(0, limit);
  // A document names who added it, and nobody did by hand: the first active
  // admin stands in. The shelf row names nobody, as no one has changed it.
  const admin = await get(`SELECT id FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1`);
  if (!admin) throw new Error('No file was added: there is no active admin to add it under');
  const said = [];
  for (const f of files) said.push(await copyOne(f, admin.id));
  const left = queue.length - files.length;
  return said.join('; ') + (left ? `; ${left} to go` : '');
}

async function copyOne(f, userId) {
  const bytes = bytesOf(f.base64);
  if (bytes.length !== f.size) throw new Error(`${f.filename} is ${bytes.length} bytes, not the ${f.size} it was sent as`);
  // In already: this job's own upload (by its note), or one made by hand?
  const had = await get(
    `SELECT d.id, d.status, df.note IS ? AS ours,
            EXISTS (SELECT 1 FROM asset_files a WHERE a.document_id = d.id) AS shelved
       FROM documents d JOIN document_files df ON df.document_id = d.id
      WHERE d.doc_type = 'uploaded' AND (df.note = ? OR (df.filename = ? AND df.size = ?))
      ORDER BY df.note IS ? DESC, d.id LIMIT 1`,
    noteOf(f), noteOf(f), f.filename, f.size, noteOf(f)
  );
  let documentId = had?.id;
  if (!had) {
    const doc = await docs.uploadDocument({ title: f.title },
      { bytes, format: f.format, mime: f.contentType, filename: f.filename }, userId, { note: noteOf(f) });
    documentId = doc.id;
  }
  // Only its own upload is shelved again, and not once void. One made by hand
  // is wherever the team put it.
  const shelve = !had || (had.ours && had.status === 'issued' && !had.shelved);
  await batch([
    ...(shelve ? [{
      sql: `INSERT INTO asset_files (title, shelf, document_id, owner, notes, tags, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [f.title, f.shelf, documentId, f.owner, f.notes, f.tags, sqlNow()],
    }] : []),
    { sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING`, params: [mark(f), String(documentId), sqlNow()] },
  ]);
  if (!had) return `${f.filename} added to ${f.shelf}`;
  if (shelve) return `${f.filename} was already in Documents; put on ${f.shelf}`;
  return had.shelved ? `${f.filename} was already on a shelf` : `${f.filename} was already in Documents; left as it is`;
}
