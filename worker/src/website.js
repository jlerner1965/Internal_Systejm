// The company website, as the system keeps up with it (nightly, at
// WEBSITE_HOUR UTC): every file its pages use — technical data sheets,
// brochures, white papers, photos, logos, videos — found from the sitemap and
// copied into R2 under website/, so the team has them on Assets → From the
// website without going to the site, and a file the website replaces keeps
// its earlier copy. Nothing here writes to the website or deletes a copy.
//
// Only the website's own origin is read (WEBSITE_URL, the www host by
// default): links to other sites are never followed. The page reading is a
// small scanner rather than the Workers HTMLRewriter, so the same code runs
// in the smoke test under Node.
import { get, all, batch, currentEnv } from './db.js';
import { sqlNow } from './validate.js';

export const DEFAULT_SITE = 'https://www.aragocorminerals.com';
export const WEBSITE_HOUR = 12; // after the nightly backup's parts (10:00 and 11:00)
export const COPY_LIMIT = 25 * 1024 * 1024; // the same ceiling as an upload
export const COPY_BATCH = 12; // files copied per run; the rest wait for the next
const PAGE_LIMIT = 200;
const USER_AGENT = 'AragoCor-internal-system/1.0 (nightly website check)';

// What is kept, by extension. SVG is left out on purpose: it can carry script,
// and these files are served back from the system's own address.
export const KINDS = { pdf: 'pdf', jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', gif: 'image', avif: 'image', mp4: 'video', webm: 'video' };
export const TYPES = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm',
};

export function siteOrigin() {
  try {
    const set = String(currentEnv().WEBSITE_URL || '').trim();
    return new URL(set || DEFAULT_SITE).origin;
  } catch {
    return DEFAULT_SITE;
  }
}

// aragocorminerals.com and www.aragocorminerals.com are the same site.
const bareHost = (host) => String(host).toLowerCase().replace(/^www\./, '');
export function sameSite(url, site) {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && bareHost(u.host) === bareHost(new URL(site).host);
  } catch {
    return false;
  }
}

export const extOf = (path) => (/\.([a-z0-9]+)$/i.exec(String(path).split('?')[0]) || [])[1]?.toLowerCase() || '';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEntities = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});

const TAG_RE = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*\/?>/g;
const ATTR_RE = /([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;

/** Every start tag in the page, with its attributes (names in lower case). */
export function tagsOf(html) {
  // Comments, scripts and styles hold no tags of the page's own.
  const text = String(html).replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const tags = [];
  for (const m of text.matchAll(TAG_RE)) {
    const attrs = {};
    for (const a of (m[2] || '').matchAll(ATTR_RE)) attrs[a[1].toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    tags.push({ name: m[1].toLowerCase(), attrs });
  }
  return tags;
}

const srcsetUrls = (v) => String(v || '').split(/,\s+|,(?=[^\s])/).map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);

/**
 * The files a page uses, on the website's own origin: the path (no query),
 * its kind, and the image's own description (alt) where the page gives one.
 */
export function filesOf(html, pageUrl, site) {
  const found = [];
  const add = (value, alt = null) => {
    if (!value) return;
    let u;
    try { u = new URL(value, pageUrl); } catch { return; }
    if (!sameSite(u.href, site)) return;
    const kind = KINDS[extOf(u.pathname)];
    if (kind) found.push({ path: u.pathname, kind, alt: alt && alt.trim() ? alt.trim() : null });
  };
  for (const { name, attrs } of tagsOf(html)) {
    if (name === 'img') {
      add(attrs.src, attrs.alt);
      add(attrs['data-src'], attrs.alt);
      for (const u of srcsetUrls(attrs.srcset)) add(u, attrs.alt);
    } else if (name === 'source') {
      add(attrs.src);
      for (const u of srcsetUrls(attrs.srcset)) add(u);
    } else if (name === 'video' || name === 'audio') {
      add(attrs.src);
      add(attrs.poster);
    } else if (name === 'a' || name === 'link') {
      add(attrs.href);
    } else if (name === 'meta' && /^(og:image|og:video|twitter:image)/i.test(attrs.property || attrs.name || '')) {
      add(attrs.content);
    }
  }
  return found;
}

/** A readable name from the file's own name, or the website's description of it. */
export function titleFor(path, alt) {
  if (alt && alt.length <= 120) return alt;
  const base = decodeURIComponent(String(path).split('/').pop() || path).replace(/\.[a-z0-9]+$/i, '');
  const tds = /^tds-([a-z]{2})-(\d{3})-(.+)$/i.exec(base);
  if (tds) return `TDS-${tds[1].toUpperCase()}-${tds[2]} · ${words(tds[3])}`;
  return words(base.replace(/^(ind|industry)-/i, 'industry-'));
}
function words(s) {
  const t = String(s).replace(/[-_]+/g, ' ')
    .replace(/\b([a-z]{2}) cal\b/gi, (m, a) => `${a.toUpperCase()}-CAL`)
    .replace(/\baragocor\b/gi, 'AragoCor').replace(/\baragosan\b/gi, 'AragoSan')
    .replace(/\b(gcc|qc|tds|us|omri)\b/gi, (m) => m.toUpperCase())
    .replace(/\b(v\d+|\d+x\d+|@\dx)\b/gi, '')
    .replace(/^industry /i, 'Industry: ')
    .replace(/\s+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Where a file belongs on the page: data sheets, brochures, photos… */
export function groupOf(path, kind) {
  const p = String(path).toLowerCase();
  if (kind === 'pdf') return /\/tds-|technical-data-sheet/.test(p) ? 'tds' : /brochure|company-overview/.test(p) ? 'brochure' : 'paper';
  if (kind === 'video') return 'video';
  if (/\/brochures\//.test(p)) return 'cover';
  if (/logo|icon|favicon|apple-touch/.test(p)) return 'logo';
  return 'photo';
}

const fetchSite = (url, init = {}, ms = 20000) => fetch(url, {
  ...init,
  redirect: 'follow',
  headers: { 'User-Agent': USER_AGENT, ...(init.headers || {}) },
  signal: AbortSignal.timeout(ms),
});

// At most `width` at a time: polite to the website, and quick.
async function pool(items, width, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

const pathOf = (url) => { try { return new URL(url).pathname || '/'; } catch { return String(url); } };

/**
 * Reads the sitemap and every page on it. Returns the pages, the files they
 * use (path → kind, the pages using it, the first description given) and the
 * pages that did not load.
 */
export async function crawl(site = siteOrigin()) {
  const res = await fetchSite(`${site}/sitemap.xml`, { headers: { Accept: 'application/xml,text/xml' } });
  if (!res.ok) throw new Error(`The website's sitemap answered ${res.status}`);
  const xml = await res.text();
  const pages = [...new Set([...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)]
    .map((m) => decodeEntities(m[1])).filter((u) => sameSite(u, site)))].slice(0, PAGE_LIMIT);
  if (!pages.length) throw new Error("The website's sitemap lists no pages");
  const files = new Map();
  const failed = [];
  await pool(pages, 6, async (url) => {
    try {
      const r = await fetchSite(url, { headers: { Accept: 'text/html' } });
      if (!r.ok) { r.body?.cancel().catch(() => {}); failed.push(`${pathOf(url)} answered ${r.status}`); return; }
      const html = await r.text();
      for (const f of filesOf(html, r.url || url, site)) {
        const had = files.get(f.path) || { path: f.path, kind: f.kind, alt: null, pages: new Set() };
        had.pages.add(pathOf(url));
        if (!had.alt && f.alt) had.alt = f.alt;
        files.set(f.path, had);
      }
    } catch (err) {
      failed.push(`${pathOf(url)}: ${err?.message || err}`);
    }
  });
  return { site, pages: pages.map(pathOf), files, failed };
}

// New files go in as waiting; one the website changed (another version tag or
// size) waits to be copied again, as does one whose copy failed. A file seen
// again after it had gone is back.
const UPSERT_SQL = `
  INSERT INTO site_files (path, kind, title, alt, pages, content_type, bytes, etag, last_modified, status, first_seen, last_seen)
  SELECT json_extract(value, '$.path'), json_extract(value, '$.kind'), json_extract(value, '$.title'), json_extract(value, '$.alt'),
         json_extract(value, '$.pages'), json_extract(value, '$.content_type'), json_extract(value, '$.bytes'),
         json_extract(value, '$.etag'), json_extract(value, '$.last_modified'), 'pending', ?2, ?2
    FROM json_each(?1) WHERE true
  ON CONFLICT (path) DO UPDATE SET
    title = excluded.title, alt = excluded.alt, pages = excluded.pages, last_seen = excluded.last_seen, gone_at = NULL,
    status = CASE
      WHEN site_files.status = 'failed' THEN 'pending'
      WHEN excluded.etag IS NOT NULL AND site_files.etag IS NOT NULL AND excluded.etag != site_files.etag THEN 'pending'
      WHEN excluded.bytes IS NOT NULL AND site_files.bytes IS NOT NULL AND excluded.bytes != site_files.bytes THEN 'pending'
      ELSE site_files.status END,
    etag = COALESCE(excluded.etag, site_files.etag),
    last_modified = COALESCE(excluded.last_modified, site_files.last_modified),
    content_type = COALESCE(site_files.content_type, excluded.content_type)`;
// Only after a check that read every page: a file on a page that failed to
// load has not gone.
const GONE_SQL = `UPDATE site_files SET gone_at = ?1 WHERE gone_at IS NULL AND path NOT IN (SELECT value FROM json_each(?2))`;

/**
 * Records what the crawl found: asks the website for each file's size and
 * version tag (HEAD), then writes every row in one statement. Returns how
 * many were new, changed, gone and back.
 */
export async function recordFiles(crawled) {
  const { site, files, failed } = crawled;
  const before = new Map((await all('SELECT path, etag, bytes, status, gone_at FROM site_files')).map((r) => [r.path, r]));
  const rows = [];
  await pool([...files.values()], 8, async (f) => {
    let head = {};
    try {
      const r = await fetchSite(site + f.path, { method: 'HEAD' });
      if (r.ok) head = { bytes: Number(r.headers.get('content-length')) || null, etag: r.headers.get('etag'), last_modified: r.headers.get('last-modified') };
    } catch { /* the copy step asks again */ }
    rows.push({
      path: f.path, kind: f.kind, title: titleFor(f.path, f.alt), alt: f.alt,
      pages: JSON.stringify([...f.pages].sort().slice(0, 50)),
      content_type: TYPES[extOf(f.path)] || null, bytes: head.bytes ?? null, etag: head.etag ?? null, last_modified: head.last_modified ?? null,
    });
  });
  rows.sort((a, b) => a.path.localeCompare(b.path));
  const now = sqlNow();
  const writes = [];
  if (rows.length) writes.push({ sql: UPSERT_SQL, params: [JSON.stringify(rows), now] });
  const complete = failed.length === 0;
  if (complete) writes.push({ sql: GONE_SQL, params: [now, JSON.stringify(rows.map((r) => r.path))] });
  if (writes.length) await batch(writes);
  const counts = { found: rows.length, added: 0, changed: 0, back: 0, gone: 0 };
  for (const r of rows) {
    const had = before.get(r.path);
    if (!had) counts.added += 1;
    else if (had.gone_at) counts.back += 1;
    else if ((r.etag && had.etag && r.etag !== had.etag) || (r.bytes && had.bytes && r.bytes !== had.bytes)) counts.changed += 1;
  }
  if (complete) {
    const seen = new Set(rows.map((r) => r.path));
    for (const [path, had] of before) if (!had.gone_at && !seen.has(path)) counts.gone += 1;
  }
  return counts;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const WAITING_SQL = `SELECT id, path, kind, sha256 FROM site_files WHERE status = 'pending' AND gone_at IS NULL ORDER BY id LIMIT ?`;

/** Whether anything waits to be copied (the hourly job runs only then). */
export async function hasWaiting() {
  try {
    return !!(await get(`SELECT 1 AS x FROM site_files WHERE status = 'pending' AND gone_at IS NULL LIMIT 1`));
  } catch {
    return false;
  }
}

/**
 * Copies up to `limit` waiting files into R2, by the SHA-256 of their bytes:
 * the same bytes again are not a new version; different bytes are, and the
 * earlier copy stays. All the rows are written in one batch at the end.
 */
export async function copyWaiting(limit = COPY_BATCH) {
  const store = currentEnv().VAULT;
  if (!store) throw new Error('No copy was made: the R2 bucket (VAULT) is not bound');
  const waiting = await all(WAITING_SQL, limit);
  if (!waiting.length) return 'nothing waiting to be copied';
  const site = siteOrigin();
  const writes = [];
  const n = { copied: 0, same: 0, failed: 0, large: 0 };
  for (const f of waiting) {
    const now = sqlNow();
    try {
      const r = await fetchSite(site + f.path, {}, 60000);
      if (!r.ok) { r.body?.cancel().catch(() => {}); throw new Error(`the website answered ${r.status}`); }
      const declared = Number(r.headers.get('content-length')) || 0;
      const bytes = declared > COPY_LIMIT ? null : new Uint8Array(await r.arrayBuffer());
      if (!bytes || bytes.length > COPY_LIMIT) {
        if (!bytes) r.body?.cancel().catch(() => {});
        writes.push({ sql: `UPDATE site_files SET status = 'too_large', bytes = ?, error = ? WHERE id = ?`, params: [declared || bytes.length, `Over the ${COPY_LIMIT / 1048576} MB copy limit`, f.id] });
        n.large += 1;
        continue;
      }
      if (!bytes.length) throw new Error('the file came back empty');
      const sha = hex(await crypto.subtle.digest('SHA-256', bytes));
      const ext = extOf(f.path);
      const type = TYPES[ext] || 'application/octet-stream';
      if (sha === f.sha256) {
        writes.push({ sql: `UPDATE site_files SET status = 'copied', error = NULL WHERE id = ?`, params: [f.id] });
        n.same += 1;
        continue;
      }
      const key = `website/${sha}.${ext}`;
      const name = String(f.path.split('/').pop()).replace(/"/g, '');
      await store.put(key, bytes, { httpMetadata: { contentType: type, contentDisposition: `inline; filename="${name}"` } });
      writes.push({
        sql: `INSERT INTO site_file_versions (file_id, sha256, r2_key, bytes, content_type, copied_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (file_id, sha256) DO NOTHING`,
        params: [f.id, sha, key, bytes.length, type, now],
      });
      writes.push({
        sql: `UPDATE site_files SET sha256 = ?, r2_key = ?, bytes = ?, content_type = ?, status = 'copied', error = NULL, copied_at = ?,
                changed_at = CASE WHEN sha256 IS NULL THEN changed_at ELSE ? END WHERE id = ?`,
        params: [sha, key, bytes.length, type, now, now, f.id],
      });
      n.copied += 1;
    } catch (err) {
      writes.push({ sql: `UPDATE site_files SET status = 'failed', error = ? WHERE id = ?`, params: [String(err?.message || err).slice(0, 300), f.id] });
      n.failed += 1;
    }
  }
  await batch(writes);
  const left = (await get(`SELECT COUNT(*) AS n FROM site_files WHERE status = 'pending' AND gone_at IS NULL`)).n;
  const said = [`copied ${n.copied}`];
  if (n.same) said.push(`${n.same} unchanged`);
  if (n.large) said.push(`${n.large} too large to copy`);
  if (n.failed) said.push(`${n.failed} failed`);
  return `${said.join(', ')}; ${left} waiting`;
}

/**
 * The nightly check (and "Check the website now"): read every page, record
 * the files, copy the first batch. Pages that did not load make it a failed
 * run, after recording what the others showed.
 */
export async function check() {
  const crawled = await crawl();
  const c = await recordFiles(crawled);
  const copied = await copyWaiting();
  const found = `${crawled.pages.length} pages, ${c.found} files (${c.added} new, ${c.changed} changed, ${c.gone} gone${c.back ? `, ${c.back} back` : ''}); ${copied}`;
  if (crawled.failed.length) {
    throw new Error(`${crawled.failed.length} of ${crawled.pages.length} pages did not load (${crawled.failed.slice(0, 3).join('; ')}); ${found}`);
  }
  return found;
}
