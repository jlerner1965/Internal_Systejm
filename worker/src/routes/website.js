// The website's files as the system holds them (Assets → From the website):
// the list, each copy (and its earlier versions), and, for a manager, the
// check run by hand. For anyone signed in, like the rest of Assets.
import { Hono } from 'hono';
import { get, all, currentEnv } from '../db.js';
import { requireRole } from '../auth.js';
import { sqlNow } from '../validate.js';
import { recordRuns } from '../problems.js';
import * as website from '../website.js';

export const router = new Hono();

const pagesOf = (f) => { try { return JSON.parse(f.pages || '[]'); } catch { return []; } };
const lastRun = (job) => get(`SELECT finished_at, ok, message FROM job_runs WHERE job = ? ORDER BY id DESC LIMIT 1`, job);

router.get('/files', async (c) => {
  const [files, versions, check] = await Promise.all([
    all(`SELECT id, path, kind, title, alt, pages, content_type, bytes, sha256, status, error, first_seen, last_seen, copied_at, changed_at, gone_at, was_gone_at
           FROM site_files ORDER BY path`),
    // The website's file now first, then the rest newest first by when each
    // was last its file (a version the website went back to counts again).
    all(`SELECT v.id, v.file_id, v.sha256, v.bytes, v.copied_at, v.last_copied_at
           FROM site_file_versions v JOIN site_files f ON f.id = v.file_id
          ORDER BY v.file_id, v.sha256 = f.sha256 DESC, COALESCE(v.last_copied_at, v.copied_at) DESC, v.id DESC`),
    lastRun('website'),
  ]);
  const current = new Map(files.map((f) => [f.id, f.sha256]));
  const byFile = new Map();
  for (const v of versions) {
    if (!byFile.has(v.file_id)) byFile.set(v.file_id, []);
    byFile.get(v.file_id).push({
      id: v.id, bytes: v.bytes, copied_at: v.copied_at, last_copied_at: v.last_copied_at, current: v.sha256 === current.get(v.file_id),
    });
  }
  return c.json({
    site: website.siteOrigin(),
    checked: check || null,
    files: files.map(({ sha256, ...f }) => ({
      ...f, v: sha256 ? sha256.slice(0, 12) : null, pages: pagesOf(f), group: website.groupOf(f.path, f.kind), versions: byFile.get(f.id) || [],
    })),
  });
});

// One byte range (bytes=a-b, a-, or -n): what Safari asks for before it plays
// a video. Anything else (several ranges, nonsense) gets the whole file.
function rangeOf(header) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) return { suffix: Number(m[2]) };
  return { offset: Number(m[1]), end: m[2] ? Number(m[2]) : null };
}

router.get('/files/:id{[0-9]+}/file', async (c) => {
  const id = Number(c.req.param('id'));
  const version = c.req.query('version');
  const row = version
    ? await get(`SELECT f.path, v.r2_key, v.content_type FROM site_file_versions v JOIN site_files f ON f.id = v.file_id WHERE v.file_id = ? AND v.id = ?`, id, Number(version) || 0)
    : await get(`SELECT path, r2_key, content_type FROM site_files WHERE id = ?`, id);
  if (!row) return c.json({ error: 'Not found' }, 404);
  if (!row.r2_key) return c.json({ error: 'Not copied yet: the website check copies it on its next run' }, 404);
  const store = currentEnv().VAULT;
  if (!store) return c.json({ error: 'File storage is not configured: the VAULT R2 binding is missing' }, 503);
  // A range is measured against the copy's size first, so one that runs past
  // the end is cut to it, and one that starts past it is refused (416).
  const wanted = rangeOf(c.req.header('Range'));
  let range = null;
  if (wanted) {
    const head = await store.head(row.r2_key);
    if (!head) return c.json({ error: 'The copy is missing from storage' }, 404);
    const size = head.size;
    const start = wanted.suffix != null ? Math.max(0, size - wanted.suffix) : wanted.offset;
    const end = wanted.suffix != null || wanted.end == null ? size - 1 : Math.min(size - 1, wanted.end);
    if (!size || start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, 'Cache-Control': 'no-store' } });
    }
    range = { offset: start, length: end - start + 1, size };
  }
  const obj = await store.get(row.r2_key, range ? { range: { offset: range.offset, length: range.length } } : undefined);
  if (!obj) return c.json({ error: 'The copy is missing from storage' }, 404);
  const name = String(row.path.split('/').pop()).replace(/"/g, '');
  const headers = {
    'Content-Type': row.content_type || obj.httpMetadata?.contentType || 'application/octet-stream',
    'Content-Disposition': `${c.req.query('download') ? 'attachment' : 'inline'}; filename="${name}"`,
    'Cache-Control': 'private, max-age=3600',
    'Accept-Ranges': 'bytes',
  };
  if (range) {
    headers['Content-Range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${range.size}`;
    headers['Content-Length'] = String(range.length);
    return new Response(obj.body, { status: 206, headers });
  }
  return new Response(obj.body, { headers });
});

// By hand: the same check the night runs, written down the same way.
router.post('/check', requireRole('manager'), async (c) => {
  const started = sqlNow();
  let ok = true;
  let message;
  try {
    message = await website.check();
  } catch (err) {
    ok = false;
    message = err?.message || String(err);
  }
  await recordRuns([{ job: 'website', started, finished: sqlNow(), ok, message }]).catch(() => {});
  return c.json({ ok, message }, ok ? 200 : 502);
});

router.post('/copy', requireRole('manager'), async (c) => c.json({ ok: true, message: await website.copyWaiting() }));
