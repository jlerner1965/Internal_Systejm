// Assets (the asset locker, in the code and the API) — the Worker port of
// server/src/routes/locker.js: files on shelves, links, domains.
import { Hono } from 'hono';
import { get, all, run } from '../db.js';
import { crudRouter } from './masters.js';
import { requireRole } from '../auth.js';
import * as docs from '../documents.js';
import { decodeFile, UPLOADED } from './documents.js';
import { badReq, isStr, isDate, parseLink, sqlNow, today, readBody } from '../validate.js';

// A domain that will not renew by itself is flagged this many days before it
// expires: time enough to renew, not so early that the warning becomes wallpaper.
const RENEWAL_WINDOW_DAYS = 30;

// What people paste is rarely the bare domain. "https://www.AragoCorMinerals.com/about"
// and "aragocorminerals.com" are the same asset, so both reduce to the second
// before validation and UNIQUE catches the repeat, rather than the list growing
// a near-duplicate. www. is dropped only when a registrable name remains —
// www.com is itself a domain.
const DOMAIN_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

function normalizeDomain(input) {
  const host = input.trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '') // scheme
    .split(/[/?#]/)[0] // path, query, fragment
    .replace(/:\d+$/, '') // port
    .replace(/\.$/, '') // root dot
    .replace(/^www\.(?=[^.]+\.)/, '');
  return DOMAIN_RE.test(host) ? host : null;
}

// ---- domains ----------------------------------------------------------------
// Renewal status is worked out in SQL, next to the dates, so the locker page
// and the dashboard cannot disagree about which domains need someone:
//   expired — past its expiry date, auto-renew off
//   check   — past its date with auto-renew on. It has probably renewed, but a
//             declined card is exactly how auto-renew fails, so someone confirms
//             it and records the new date.
//   due     — expires inside the window and will not renew by itself
//   unknown — no expiry date recorded yet
//   ok      — everything else
export const domains = crudRouter({
  table: 'domains',
  // "Today" is the business's date in California, not the server's UTC one —
  // otherwise a domain expiring today reads as expired from 5pm the day before.
  listSql: `WITH t AS (SELECT ? AS today)
            SELECT d.*, u.full_name AS updated_by_name,
              CAST(julianday(d.expires_on) - julianday(t.today) AS INTEGER) AS days_left,
              CASE
                WHEN d.expires_on IS NULL THEN 'unknown'
                WHEN d.expires_on < t.today THEN CASE d.auto_renew WHEN 1 THEN 'check' ELSE 'expired' END
                WHEN d.auto_renew = 0 AND d.expires_on <= date(t.today, '+${RENEWAL_WINDOW_DAYS} days') THEN 'due'
                ELSE 'ok'
              END AS renewal
            FROM domains d CROSS JOIN t LEFT JOIN users u ON u.id = d.updated_by
            ORDER BY d.domain`,
  listParams: () => [today()],
  conflict: 'That domain is already listed',
  parse(b, c) {
    if (!isStr(b.domain)) throw badReq('Domain is required');
    const domain = normalizeDomain(b.domain);
    if (!domain) throw badReq('Enter a domain name like aragocorminerals.com');
    if (b.expires_on != null && b.expires_on !== '' && !isDate(b.expires_on)) {
      throw badReq('Expiry date must be a date (YYYY-MM-DD)');
    }
    return {
      domain,
      registrar: b.registrar?.trim(),
      expires_on: isDate(b.expires_on) ? b.expires_on : null,
      auto_renew: b.auto_renew === true || b.auto_renew === 1 ? 1 : 0,
      dns_host: b.dns_host?.trim(),
      purpose: b.purpose?.trim(),
      managed_by: b.managed_by?.trim(),
      notes: b.notes?.trim(),
      updated_by: c.get('user').id,
      updated_at: sqlNow(),
    };
  },
});

// ---- links ------------------------------------------------------------------
export const links = crudRouter({
  table: 'asset_links',
  listSql: `SELECT l.*, u.full_name AS updated_by_name
            FROM asset_links l LEFT JOIN users u ON u.id = l.updated_by
            ORDER BY l.category COLLATE NOCASE, l.title COLLATE NOCASE`,
  writeRole: 'staff',
  deleteRole: 'manager',
  parse(b, c) {
    if (!isStr(b.title)) throw badReq('Title is required');
    if (!isStr(b.url)) throw badReq('Link is required');
    const url = parseLink(b.url);
    if (!url) throw badReq('Link must be a web address, starting https://');
    // The locker says who holds a login; it never holds one.
    if (url.username || url.password) {
      throw badReq('Take the login out of the link — passwords are never stored here');
    }
    if (!isStr(b.category)) throw badReq('Category is required');
    return {
      title: b.title.trim(),
      url: url.href,
      category: b.category.trim().replace(/\s+/g, ' '),
      owner: b.owner?.trim(),
      notes: b.notes?.trim(),
      updated_by: c.get('user').id,
      updated_at: sqlNow(),
    };
  },
});

// ---- files ------------------------------------------------------------------
// A file on a shelf. The bytes go through the Documents vault as an uploaded
// document (versioned, backed up, open from Documents too); the row here is
// the shelf, the name people know it by, and who keeps it. D1 has no
// transaction across the vault write, so the row is inserted after the file
// lands — a failed upload leaves nothing on the shelf.
export const files = new Hono();
const FILE_SQL = `SELECT f.*, d.file_format, d.file_size, d.status AS document_status, u.full_name AS updated_by_name
                    FROM asset_files f
                    JOIN documents d ON d.id = f.document_id
                    LEFT JOIN users u ON u.id = f.updated_by`;
const fileById = (id) => get(`${FILE_SQL} WHERE f.id = ?`, id);

function fileFields(b) {
  if (!isStr(b.title)) throw badReq('A name is required');
  if (!isStr(b.shelf)) throw badReq('A shelf is required — Brand, Website, Sales material…');
  return {
    title: b.title.trim(),
    shelf: b.shelf.trim().replace(/\s+/g, ' '),
    owner: b.owner?.trim() || null,
    notes: b.notes?.trim() || null,
    tags: b.tags?.trim() || null,
  };
}

files.get('/', async (c) => c.json(await all(`${FILE_SQL} ORDER BY f.shelf COLLATE NOCASE, f.title COLLATE NOCASE`)));

files.post('/', async (c) => {
  const b = await readBody(c);
  const fields = fileFields(b);
  if (!b.file_base64) throw badReq('Choose the file to add');
  const file = decodeFile(b, UPLOADED);
  const user = c.get('user');
  const doc = await docs.uploadDocument({ title: fields.title }, file, user.id);
  const r = await run(
    `INSERT INTO asset_files (title, shelf, document_id, owner, notes, tags, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    fields.title, fields.shelf, doc.id, fields.owner, fields.notes, fields.tags, user.id, sqlNow()
  );
  return c.json(await fileById(Number(r.lastInsertRowid)), 201);
});

files.put('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const row = await fileById(id);
  if (!row) return c.json({ error: 'Not found' }, 404);
  const b = await readBody(c);
  const fields = fileFields(b);
  const user = c.get('user');
  // A new file replaces the old one as a new version; the old stays in the vault.
  if (b.file_base64) await docs.reviseDocument(row.document_id, decodeFile(b, UPLOADED), 'Replaced on Assets', user.id);
  await run(
    `UPDATE asset_files SET title = ?, shelf = ?, owner = ?, notes = ?, tags = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
    fields.title, fields.shelf, fields.owner, fields.notes, fields.tags, user.id, sqlNow(), id
  );
  if (b.file_base64 || row.title !== fields.title) await run('UPDATE documents SET title = ? WHERE id = ?', fields.title, row.document_id);
  return c.json(await fileById(id));
});

files.delete('/:id', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  if (!(await fileById(id))) return c.json({ error: 'Not found' }, 404);
  await run('DELETE FROM asset_files WHERE id = ?', id);
  return c.json({ ok: true });
});
