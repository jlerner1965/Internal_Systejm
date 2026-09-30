// The website's history (Marketing → Website history): each night's check of
// every page on the sitemap — its title, description, main heading, words,
// and what a search engine or a phone would miss — scored out of 100, with
// what changed since the night before written down as the site's history.
// The history also holds the site's past from its repository (merged pull
// requests and audit reports, site-history.json, and new pull requests each
// night once a read-only GitHub token is set), and notes people add of what
// they changed. Visitors (GA4) and website enquiries sit beside it on the
// page, so a change can be read against what came after.
//
// Nothing here writes to the website. Rows are added or updated, never
// removed: a page the sitemap drops is marked gone.
import { get, all, batch } from './db.js';
import { sqlNow } from './validate.js';
import { tagsOf, decodeEntities } from './html.js';
import * as keys from './keys.js';
import HISTORY from './site-history.json' with { type: 'json' };

// What a page can be missing, in the words the page shows, and what each
// costs of its 100. A page that did not load scores 0.
export const ISSUES = {
  not_ok: { label: 'Did not load', weight: 100 },
  noindex: { label: 'Hidden from search engines (noindex)', weight: 20 },
  no_title: { label: 'No page title', weight: 20 },
  no_description: { label: 'No search description', weight: 15 },
  no_h1: { label: 'No main heading (H1)', weight: 10 },
  no_viewport: { label: 'Not set up for phones (no viewport)', weight: 10 },
  img_no_alt: { label: 'Images with no description (alt)', weight: 10 },
  many_h1: { label: 'More than one main heading (H1)', weight: 5 },
  title_long: { label: 'Title over 65 characters (cut off in search)', weight: 5 },
  title_short: { label: 'Title under 15 characters', weight: 5 },
  description_long: { label: 'Description over 160 characters (cut off in search)', weight: 5 },
  description_short: { label: 'Description under 50 characters', weight: 5 },
  duplicate_title: { label: 'Same title as another page', weight: 5 },
  duplicate_description: { label: 'Same description as another page', weight: 5 },
  no_canonical: { label: 'No canonical address', weight: 5 },
  no_og_image: { label: 'No sharing image (og:image)', weight: 5 },
  no_structured_data: { label: 'No structured data (JSON-LD)', weight: 5 },
  no_lang: { label: 'No language set', weight: 5 },
  thin: { label: 'Under 150 words', weight: 5 },
  heavy: { label: 'Page over 250 KB of HTML', weight: 5 },
  slow: { label: 'Slow to answer (over 2.5 s)', weight: 5 },
};
export const issueLabel = (code) => ISSUES[code]?.label || code;
const LIMITS = { titleMax: 65, titleMin: 15, descMax: 160, descMin: 50, thinWords: 150, heavyBytes: 250 * 1024, slowMs: 2500 };

export const REPO = 'jlerner1965/aragocor-site';
export const REPO_KEY = 'website_repo_token';

const clean = (s) => decodeEntities(String(s ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** What one page says about itself, from its HTML. */
export async function pageFacts(html) {
  const raw = String(html);
  const tags = tagsOf(raw);
  const metaOf = (name) => tags.find((t) => t.name === 'meta'
    && String(t.attrs.name || t.attrs.property || '').toLowerCase() === name)?.attrs.content;
  const visible = raw.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const text = clean(visible.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/i, ' '));
  const h1s = [...visible.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi)].map((m) => clean(m[1])).filter(Boolean);
  const html_ = tags.find((t) => t.name === 'html');
  return {
    title: clean((/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(visible) || [])[1]) || null,
    description: clean(metaOf('description')) || null,
    h1: h1s[0] || null,
    h1s: h1s.length,
    words: text ? text.split(' ').length : 0,
    text_hash: hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    canonical: !!tags.find((t) => t.name === 'link' && /(^|\s)canonical(\s|$)/i.test(t.attrs.rel || '') && t.attrs.href),
    og_image: !!metaOf('og:image'),
    structured: /<script\b[^>]*type\s*=\s*["']?application\/ld\+json/i.test(raw),
    viewport: !!metaOf('viewport'),
    lang: !!(html_ && html_.attrs.lang),
    noindex: /noindex/i.test(metaOf('robots') || ''),
    img_no_alt: tags.filter((t) => t.name === 'img' && !('alt' in t.attrs)).length,
  };
}

/** The issue codes for one loaded page (duplicates are found across pages). */
export function issuesOf(f, { ms, bytes } = {}) {
  const out = [];
  if (f.noindex) out.push('noindex');
  if (!f.title) out.push('no_title');
  else if (f.title.length > LIMITS.titleMax) out.push('title_long');
  else if (f.title.length < LIMITS.titleMin) out.push('title_short');
  if (!f.description) out.push('no_description');
  else if (f.description.length > LIMITS.descMax) out.push('description_long');
  else if (f.description.length < LIMITS.descMin) out.push('description_short');
  if (!f.h1s) out.push('no_h1');
  else if (f.h1s > 1) out.push('many_h1');
  if (!f.viewport) out.push('no_viewport');
  if (f.img_no_alt) out.push('img_no_alt');
  if (!f.canonical) out.push('no_canonical');
  if (!f.og_image) out.push('no_og_image');
  if (!f.structured) out.push('no_structured_data');
  if (!f.lang) out.push('no_lang');
  if (f.words < LIMITS.thinWords) out.push('thin');
  if (bytes > LIMITS.heavyBytes) out.push('heavy');
  if (ms > LIMITS.slowMs) out.push('slow');
  return out;
}

export const scoreOf = (issues) => Math.max(0, 100 - issues.reduce((s, c) => s + (ISSUES[c]?.weight || 0), 0));

const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const listed = (items, n = 8) => (items.length > n ? `${items.slice(0, n).join(', ')} and ${items.length - n} more` : items.join(', '));
const quoted = (s) => (s ? `“${s}”` : 'none');

// Each page, added or brought up to date in one statement.
const PAGES_SQL = `
  INSERT INTO site_pages (path, status, title, description, h1, words, text_hash, bytes, ms, score, issues, first_seen, last_seen, changed_at)
  SELECT json_extract(value, '$.path'), json_extract(value, '$.status'), json_extract(value, '$.title'), json_extract(value, '$.description'),
         json_extract(value, '$.h1'), json_extract(value, '$.words'), json_extract(value, '$.text_hash'), json_extract(value, '$.bytes'),
         json_extract(value, '$.ms'), json_extract(value, '$.score'), json_extract(value, '$.issues'), ?2, ?2, NULL
    FROM json_each(?1) WHERE true
  ON CONFLICT (path) DO UPDATE SET
    status = excluded.status, last_seen = excluded.last_seen, gone_at = NULL,
    title = CASE WHEN excluded.status = 200 THEN excluded.title ELSE site_pages.title END,
    description = CASE WHEN excluded.status = 200 THEN excluded.description ELSE site_pages.description END,
    h1 = CASE WHEN excluded.status = 200 THEN excluded.h1 ELSE site_pages.h1 END,
    words = CASE WHEN excluded.status = 200 THEN excluded.words ELSE site_pages.words END,
    text_hash = CASE WHEN excluded.status = 200 THEN excluded.text_hash ELSE site_pages.text_hash END,
    bytes = COALESCE(excluded.bytes, site_pages.bytes), ms = COALESCE(excluded.ms, site_pages.ms),
    score = excluded.score,
    issues = CASE WHEN excluded.status = 200 THEN excluded.issues ELSE site_pages.issues END,
    changed_at = CASE WHEN excluded.status = 200 AND site_pages.text_hash IS NOT NULL AND site_pages.text_hash IS NOT excluded.text_hash
                      THEN excluded.last_seen ELSE site_pages.changed_at END`;
const PAGES_GONE_SQL = `UPDATE site_pages SET gone_at = ?1 WHERE gone_at IS NULL AND path NOT IN (SELECT value FROM json_each(?2))`;
const CHANGES_SQL = `
  INSERT INTO site_changes (at, source, kind, path, title, detail, ref, url)
  SELECT json_extract(value, '$.at'), json_extract(value, '$.source'), json_extract(value, '$.kind'), json_extract(value, '$.path'),
         json_extract(value, '$.title'), json_extract(value, '$.detail'), json_extract(value, '$.ref'), json_extract(value, '$.url')
    FROM json_each(?1) WHERE true
  ON CONFLICT (source, ref) DO NOTHING`;
const AUDIT_SQL = `INSERT INTO site_audits (checked_at, pages, files, score, issues, detail) VALUES (?, ?, ?, ?, ?, ?)`;

/**
 * Records one night's pages: each page's facts, issues and score; the site's
 * score; and what changed since the last check, as history. `results` has
 * every page on the sitemap ({ path, status, ms, bytes, facts } — facts only
 * for a page that loaded); `files` is what recordFiles found; `complete`
 * says every page loaded (only then can a page have gone).
 */
export async function recordPages(results, files, { complete, now = sqlNow() } = {}) {
  const before = new Map((await all('SELECT path, status, title, description, h1, words, text_hash, issues, gone_at FROM site_pages')).map((r) => [r.path, r]));
  const lastAudit = await get('SELECT score FROM site_audits ORDER BY id DESC LIMIT 1');
  // Duplicates are counted among the pages that loaded.
  const count = (key) => {
    const n = new Map();
    for (const r of results) if (r.facts?.[key]) n.set(r.facts[key], (n.get(r.facts[key]) || 0) + 1);
    return n;
  };
  const titles = count('title');
  const descriptions = count('description');
  // A page that did not load scores 0 and counts as "Did not load"; what it
  // was missing when it last loaded is kept for when it is back.
  const pages = results.map((r) => {
    if (!r.facts) return { path: r.path, status: r.status || 0, ms: r.ms ?? null, bytes: null, issues: [], score: 0 };
    const issues = issuesOf(r.facts, r);
    if (r.facts.title && titles.get(r.facts.title) > 1) issues.push('duplicate_title');
    if (r.facts.description && descriptions.get(r.facts.description) > 1) issues.push('duplicate_description');
    return { ...r.facts, path: r.path, status: 200, ms: r.ms ?? null, bytes: r.bytes ?? null, issues, score: scoreOf(issues) };
  });
  const score = pages.length ? Math.round(pages.reduce((s, p) => s + p.score, 0) / pages.length) : null;
  const byIssue = {};
  for (const p of pages) for (const c of p.status === 200 ? p.issues : ['not_ok']) byIssue[c] = (byIssue[c] || 0) + 1;
  const issueCount = Object.values(byIssue).reduce((s, n) => s + n, 0);

  const changes = [];
  const add = (kind, title, detail = null, path = null) => changes.push({ at: now, source: 'check', kind, path, title, detail, ref: null, url: null });
  if (!before.size) {
    add('baseline', `First check of the website: ${pages.length} pages, ${files?.found ?? 0} files, score ${score}`,
      `${issueCount} things to fix across the pages. From here, each night’s check writes down what changed.`);
  } else {
    for (const p of pages) {
      const had = before.get(p.path);
      if (!had || had.gone_at) {
        add(had ? 'page_back' : 'page_added', `${had ? 'Page back' : 'New page'}: ${p.path}`, p.title ? quoted(p.title) : null, p.path);
        continue;
      }
      const wasUp = had.status === 200;
      if (p.status !== 200) {
        // Said once, when it stops loading; what it says is compared when it is back.
        if (wasUp) add('issue', `New on ${p.path}: ${issueLabel('not_ok')}`, p.status ? `It answered ${p.status}` : 'No answer', p.path);
        continue;
      }
      if (!wasUp) add('fixed', `Fixed on ${p.path}: ${issueLabel('not_ok')}`, null, p.path);
      // Against what it said when it last loaded (kept through nights it did not).
      if (!had.text_hash) continue;
      if (p.title !== had.title) add('title', `Title changed on ${p.path}`, `${quoted(had.title)} → ${quoted(p.title)}`, p.path);
      if (p.description !== had.description) add('description', `Description changed on ${p.path}`, `${quoted(had.description)} → ${quoted(p.description)}`, p.path);
      if (p.h1 !== had.h1) add('h1', `Main heading changed on ${p.path}`, `${quoted(had.h1)} → ${quoted(p.h1)}`, p.path);
      if (p.text_hash !== had.text_hash) {
        const d = (p.words || 0) - (had.words || 0);
        add('content', `Content changed on ${p.path}`, `${had.words ?? 0} → ${p.words} words${d ? ` (${d > 0 ? '+' : ''}${d})` : ''}`, p.path);
      }
      // A slow answer one night is the network as often as the page: it
      // counts in the score, not in the history.
      const was = new Set(parse(had.issues, []).filter((c) => c !== 'slow' && c !== 'not_ok'));
      const is = new Set(p.issues.filter((c) => c !== 'slow'));
      const fixed = [...was].filter((c) => !is.has(c));
      const fresh = [...is].filter((c) => !was.has(c));
      if (fixed.length) add('fixed', `Fixed on ${p.path}: ${listed(fixed.map(issueLabel), 3)}`, null, p.path);
      if (fresh.length) add('issue', `New on ${p.path}: ${listed(fresh.map(issueLabel), 3)}`, null, p.path);
    }
    if (complete) {
      const seen = new Set(pages.map((p) => p.path));
      for (const [path, had] of before) if (!had.gone_at && !seen.has(path)) add('page_gone', `Page gone from the sitemap: ${path}`, had.title ? quoted(had.title) : null, path);
    }
    for (const [kind, list, said] of [
      ['file_added', files?.lists?.added, (n) => `${n} new file${n === 1 ? '' : 's'} on the website`],
      ['file_changed', files?.lists?.changed, (n) => `${n} file${n === 1 ? '' : 's'} changed on the website`],
      ['file_gone', files?.lists?.gone, (n) => `${n} file${n === 1 ? '' : 's'} no longer used by the website`],
      ['file_back', files?.lists?.back, (n) => `${n} file${n === 1 ? '' : 's'} back on the website`],
    ]) if (list?.length) add(kind, said(list.length), listed(list));
    if (lastAudit?.score != null && score != null && score !== lastAudit.score) {
      add('score', `Site score ${lastAudit.score} → ${score}`, `${issueCount} things to fix across ${pages.length} pages`);
    }
  }

  const writes = [
    { sql: PAGES_SQL, params: [JSON.stringify(pages.map((p) => ({ ...p, issues: JSON.stringify(p.issues) }))), now] },
    { sql: AUDIT_SQL, params: [now, pages.length, files?.found ?? null, score, issueCount, JSON.stringify(byIssue)] },
  ];
  if (complete) writes.push({ sql: PAGES_GONE_SQL, params: [now, JSON.stringify(pages.map((p) => p.path))] });
  if (changes.length) writes.push({ sql: CHANGES_SQL, params: [JSON.stringify(changes)] });
  await batch(writes);
  return { score, issues: issueCount, changes: changes.length, first: !before.size };
}

/** The site's past from its repository, added once (and again if emptied). */
const SEED = JSON.stringify(HISTORY.map((h) => ({ ...h, kind: h.source === 'audit' ? 'report' : 'pr', path: null })));
export async function seedHistory() {
  const had = await get(`SELECT COUNT(*) AS n FROM site_changes WHERE source IN ('repo', 'audit') AND ref IN (SELECT json_extract(value, '$.ref') FROM json_each(?))`, SEED);
  if (had.n >= HISTORY.length) return 0;
  const [r] = await batch([{ sql: CHANGES_SQL, params: [SEED] }]);
  return r?.meta?.changes ?? 0;
}

const plain = (md) => String(md || '')
  .replace(/```[\s\S]*?```/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^#+\s*/gm, '').replace(/[*_`>|]/g, '').replace(/\s+/g, ' ').trim();

/**
 * New merged pull requests on the website's repository, when a read-only
 * token is set (Marketing → Website history). Without one, nothing is asked.
 * Pull requests come most recently updated first, a hundred a page: pages are
 * read until one reaches back past the newest already in the history (at most
 * ten), so a token set weeks later still brings everything since.
 */
export async function syncRepo() {
  const token = await keys.keyValue(REPO_KEY);
  if (!token) return null;
  const newest = (await get(`SELECT MAX(at) AS at FROM site_changes WHERE source = 'repo' AND kind = 'pr'`))?.at || '';
  const rows = [];
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`https://api.github.com/repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`, {
      headers: {
        Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'AragoCor-internal-system/1.0',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      throw new Error(`GitHub answered ${res.status}${res.status === 401 ? ': the repository token is not valid any more' : ''}`);
    }
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error('GitHub sent something other than a list of pull requests');
    for (const p of list) {
      if (!p || !p.merged_at || !p.number) continue;
      const body = plain(p.body);
      const url = String(p.html_url || '');
      rows.push({
        at: String(p.merged_at).replace('T', ' ').replace(/Z$/, '').slice(0, 19), source: 'repo', kind: 'pr', path: null,
        title: String(p.title || `Pull request ${p.number}`).slice(0, 200),
        detail: body ? (body.length > 280 ? `${body.slice(0, 279)}…` : body) : null,
        ref: `pr:${p.number}`, url: /^https:\/\/github\.com\//.test(url) ? url : null,
      });
    }
    const oldest = list.length ? String(list[list.length - 1].updated_at || '').replace('T', ' ').replace(/Z$/, '') : '';
    if (list.length < 100 || (newest && oldest && oldest < newest)) break;
  }
  if (!rows.length) return 0;
  const [r] = await batch([{ sql: CHANGES_SQL, params: [JSON.stringify(rows)] }]);
  return r?.meta?.changes ?? 0;
}
