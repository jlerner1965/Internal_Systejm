// The company website, as the system keeps up with it (nightly, at
// WEBSITE_HOUR UTC): every file its pages use — technical data sheets,
// brochures, white papers, photos, logos, videos — found from the sitemap and
// copied into R2 under website/, so the team has them on Assets → From the
// website without going to the site, and a file the website replaces keeps
// its earlier copy. The same reading of the pages feeds the page check and
// the site's history (site-audit.js, Marketing → Website history). Nothing
// here writes to the website or deletes a copy.
//
// Only the website's own origin is read (WEBSITE_URL, the www host by
// default): links to other sites are never followed, and a page or file the
// website redirects to another site is not taken. The page reading is a
// small scanner rather than the Workers HTMLRewriter, so the same code runs
// in the smoke test under Node.
import { get, all, batch, currentEnv } from './db.js';
import { sqlNow } from './validate.js';
import { decodeEntities, tagsOf } from './html.js';
import * as audit from './site-audit.js';

export const DEFAULT_SITE = 'https://www.aragocorminerals.com';
export const WEBSITE_HOUR = 12; // after the nightly backup's parts (10:00 and 11:00)
export const COPY_LIMIT = 25 * 1024 * 1024; // the same ceiling as an upload
export const COPY_BATCH = 12; // files copied per run; the rest wait for the next
const PAGE_LIMIT = 200;
const FILE_LIMIT = 400; // files asked about per check: well inside a Worker's subrequests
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

export { decodeEntities, tagsOf } from './html.js';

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
  const name = String(path).split('/').pop() || String(path);
  let decoded = name;
  try { decoded = decodeURIComponent(name); } catch { /* a stray % in the name: keep it as it is */ }
  const base = decoded.replace(/\.[a-z0-9]+$/i, '');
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
  // By the file's name, a word at a time: "silicone" is not an icon.
  if (/(^|[/_.-])(logo|icon|favicon|apple-touch)/.test(p.split('/').pop())) return 'logo';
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
export async function crawl(site = siteOrigin(), { onPage } = {}) {
  const locsOf = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1])).filter((u) => sameSite(u, site));
  const sitemap = async (url) => {
    const res = await fetchSite(url, { headers: { Accept: 'application/xml,text/xml' } });
    if (!res.ok) { res.body?.cancel().catch(() => {}); throw new Error(`The website's sitemap answered ${res.status}`); }
    return res.text();
  };
  const xml = await sitemap(`${site}/sitemap.xml`);
  let listed = locsOf(xml);
  // A sitemap index lists sitemaps, not pages: read each (at most 20).
  if (/<sitemapindex\b/i.test(xml)) {
    listed = [];
    for (const u of locsOf(xml).slice(0, 20)) listed.push(...locsOf(await sitemap(u)));
  }
  const pages = [...new Set(listed)].slice(0, PAGE_LIMIT);
  if (!pages.length) throw new Error("The website's sitemap lists no pages");
  const files = new Map();
  const failures = new Map();
  const read = async (url) => {
    const started = Date.now();
    try {
      const r = await fetchSite(url, { headers: { Accept: 'text/html' } });
      if (!r.ok) { r.body?.cancel().catch(() => {}); failures.set(url, { status: r.status, why: `${pathOf(url)} answered ${r.status}` }); return; }
      if (r.url && !sameSite(r.url, site)) { r.body?.cancel().catch(() => {}); failures.set(url, { status: 0, why: `${pathOf(url)} sends visitors to another site` }); return; }
      const html = await r.text();
      failures.delete(url);
      for (const f of filesOf(html, r.url || url, site)) {
        const had = files.get(f.path) || { path: f.path, kind: f.kind, alt: null, pages: new Set() };
        had.pages.add(pathOf(url));
        if (!had.alt && f.alt) had.alt = f.alt;
        files.set(f.path, had);
      }
      if (onPage) await onPage({ path: pathOf(url), status: 200, ms: Date.now() - started, bytes: new TextEncoder().encode(html).length, html });
    } catch (err) {
      failures.set(url, { status: 0, why: `${pathOf(url)}: ${err?.message || err}` });
    }
  };
  await pool(pages, 6, read);
  // A page that failed gets one more try, on its own, before it counts.
  for (const url of [...failures.keys()]) await read(url);
  if (onPage) for (const [url, f] of failures) await onPage({ path: pathOf(url), status: f.status, ms: null, bytes: null, html: null });
  return { site, pages: pages.map(pathOf), files, failed: [...failures.values()].map((f) => f.why) };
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
    title = excluded.title, alt = excluded.alt, pages = excluded.pages, last_seen = excluded.last_seen,
    was_gone_at = COALESCE(site_files.gone_at, site_files.was_gone_at), gone_at = NULL,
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
  await pool([...files.values()].slice(0, FILE_LIMIT), 8, async (f) => {
    let head = {};
    try {
      const r = await fetchSite(site + f.path, { method: 'HEAD' });
      if (r.ok && (!r.url || sameSite(r.url, site))) head = { bytes: Number(r.headers.get('content-length')) || null, etag: r.headers.get('etag'), last_modified: r.headers.get('last-modified') };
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
  // Nothing found on pages that all loaded is not a website with no files:
  // it is a check that could not see them, and marks nothing gone.
  const complete = failed.length === 0 && rows.length > 0 && files.size <= FILE_LIMIT;
  if (complete) writes.push({ sql: GONE_SQL, params: [now, JSON.stringify(rows.map((r) => r.path))] });
  if (writes.length) await batch(writes);
  const lists = { added: [], changed: [], back: [], gone: [] };
  for (const r of rows) {
    const had = before.get(r.path);
    if (!had) lists.added.push(r.path);
    else if (had.gone_at) lists.back.push(r.path);
    else if ((r.etag && had.etag && r.etag !== had.etag) || (r.bytes && had.bytes && r.bytes !== had.bytes)) lists.changed.push(r.path);
  }
  if (complete) {
    const seen = new Set(rows.map((r) => r.path));
    for (const [path, had] of before) if (!had.gone_at && !seen.has(path)) lists.gone.push(path);
  }
  return {
    found: rows.length, added: lists.added.length, changed: lists.changed.length, back: lists.back.length, gone: lists.gone.length, lists,
  };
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

// The body, read a piece at a time and given up on past `limit` bytes — so a
// big file sent without its size never has to fit in the Worker's memory.
async function bodyUpTo(res, limit) {
  const declared = Number(res.headers.get('content-length')) || 0;
  if (declared > limit || !res.body) {
    res.body?.cancel().catch(() => {});
    return declared > limit ? { over: declared } : { bytes: new Uint8Array(0) };
  }
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { reader.cancel().catch(() => {}); return { over: size }; }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.byteLength; }
  return { bytes };
}

// All of a run's writes in at most five statements, whatever the batch size.
const COPIED_SQL = `
  UPDATE site_files SET sha256 = n.sha, r2_key = n.key, bytes = n.bytes, content_type = n.type, status = 'copied', error = NULL, copied_at = n.at,
         changed_at = CASE WHEN site_files.sha256 IS NULL OR site_files.sha256 = n.sha THEN site_files.changed_at ELSE n.at END
    FROM (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.sha') AS sha, json_extract(value, '$.key') AS key,
                 json_extract(value, '$.bytes') AS bytes, json_extract(value, '$.type') AS type, json_extract(value, '$.at') AS at
            FROM json_each(?1)) AS n
   WHERE site_files.id = n.id`;
// A version seen before (the website went back to it) is marked copied again,
// keeping the date it was first copied.
const VERSIONS_SQL = `
  INSERT INTO site_file_versions (file_id, sha256, r2_key, bytes, content_type, copied_at)
  SELECT json_extract(value, '$.id'), json_extract(value, '$.sha'), json_extract(value, '$.key'), json_extract(value, '$.bytes'),
         json_extract(value, '$.type'), json_extract(value, '$.at')
    FROM json_each(?1) WHERE true
  ON CONFLICT (file_id, sha256) DO UPDATE SET last_copied_at = excluded.copied_at`;
const SAME_SQL = `UPDATE site_files SET status = 'copied', error = NULL WHERE id IN (SELECT value FROM json_each(?1))`;
const SET_STATUS_SQL = `
  UPDATE site_files SET status = n.status, error = n.error, bytes = COALESCE(n.bytes, site_files.bytes)
    FROM (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.status') AS status, json_extract(value, '$.error') AS error,
                 json_extract(value, '$.bytes') AS bytes FROM json_each(?1)) AS n
   WHERE site_files.id = n.id`;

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
  const copied = [];
  const same = [];
  const marked = []; // too large, or failed
  for (const f of waiting) {
    try {
      const r = await fetchSite(site + f.path, {}, 60000);
      if (!r.ok) { r.body?.cancel().catch(() => {}); throw new Error(`the website answered ${r.status}`); }
      if (r.url && !sameSite(r.url, site)) { r.body?.cancel().catch(() => {}); throw new Error('the website sends it from another site'); }
      const got = await bodyUpTo(r, COPY_LIMIT);
      if (got.over) {
        marked.push({ id: f.id, status: 'too_large', bytes: got.over, error: `Over the ${COPY_LIMIT / 1048576} MB copy limit` });
        continue;
      }
      if (!got.bytes.length) throw new Error('the file came back empty');
      const sha = hex(await crypto.subtle.digest('SHA-256', got.bytes));
      if (sha === f.sha256) { same.push(f.id); continue; }
      const ext = extOf(f.path);
      const type = TYPES[ext] || 'application/octet-stream';
      const key = `website/${sha}.${ext}`;
      const name = String(f.path.split('/').pop()).replace(/"/g, '');
      await store.put(key, got.bytes, { httpMetadata: { contentType: type, contentDisposition: `inline; filename="${name}"` } });
      copied.push({ id: f.id, sha, key, bytes: got.bytes.length, type, at: sqlNow() });
    } catch (err) {
      marked.push({ id: f.id, status: 'failed', bytes: null, error: String(err?.message || err).slice(0, 300) });
    }
  }
  const writes = [];
  if (copied.length) {
    writes.push({ sql: VERSIONS_SQL, params: [JSON.stringify(copied)] });
    writes.push({ sql: COPIED_SQL, params: [JSON.stringify(copied)] });
  }
  if (same.length) writes.push({ sql: SAME_SQL, params: [JSON.stringify(same)] });
  if (marked.length) writes.push({ sql: SET_STATUS_SQL, params: [JSON.stringify(marked)] });
  await batch(writes);
  const left = (await get(`SELECT COUNT(*) AS n FROM site_files WHERE status = 'pending' AND gone_at IS NULL`)).n;
  const large = marked.filter((m) => m.status === 'too_large').length;
  const failed = marked.length - large;
  const said = [`copied ${copied.length}`];
  if (same.length) said.push(`${same.length} unchanged`);
  if (large) said.push(`${large} too large to copy`);
  if (failed) said.push(`${failed} failed`);
  return `${said.join(', ')}; ${left} waiting`;
}

/**
 * The nightly check (and "Check the website now"): read every page, check
 * each (Marketing → Website history), record the files, write down what
 * changed, add new pull requests from the website's repository when a token
 * is set, and copy the first batch of files. Pages that did not load, or a
 * repository that would not answer, make it a failed run — after recording
 * everything else.
 */
export async function check() {
  const results = [];
  const crawled = await crawl(siteOrigin(), {
    onPage: async ({ html, ...page }) => { results.push({ ...page, facts: html ? await audit.pageFacts(html) : null }); },
  });
  const c = await recordFiles(crawled);
  const a = await audit.recordPages(results, c, { complete: crawled.failed.length === 0 });
  let repo = null;
  let repoFailed = null;
  try {
    repo = await audit.syncRepo();
  } catch (err) {
    repoFailed = err?.message || String(err);
  }
  const copied = await copyWaiting();
  const said = [
    `${crawled.pages.length} pages (score ${a.score}), ${c.found} files (${c.added} new, ${c.changed} changed, ${c.gone} gone${c.back ? `, ${c.back} back` : ''}); ${copied}`,
    `${a.changes} change${a.changes === 1 ? '' : 's'} written down`,
  ];
  if (repo !== null) said.push(`${repo} new pull request${repo === 1 ? '' : 's'}`);
  const found = said.join('; ');
  if (crawled.failed.length) {
    throw new Error(`${crawled.failed.length} of ${crawled.pages.length} pages did not load (${crawled.failed.slice(0, 3).join('; ')}); ${found}`);
  }
  if (repoFailed) throw new Error(`The website's repository was not read (${repoFailed}); ${found}`);
  return found;
}
