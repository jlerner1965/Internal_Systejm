// Marketing → Website history: the site's history (what the nightly check
// found, the repository's pull requests and audits, people's notes), each
// night's score, every page as last checked, and the visitors and website
// enquiries to read them against. Anyone signed in reads it and logs a
// change; a note is edited by whoever wrote it or a manager; the repository
// token is a manager's.
import { Hono } from 'hono';
import { get, all, run, currentEnv } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isDate, sqlNow, today, addDays, businessDate } from '../validate.js';
import { ApiError } from '../services.js';
import * as keys from '../keys.js';
import * as website from '../website.js';
import * as audit from '../site-audit.js';

export const router = new Hono();

const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const DAYS_BACK = 400;

// Website enquiries a day, by California's date (the business's day, like the
// rest of the system), not UTC's.
function byDay(rows) {
  const n = new Map();
  for (const r of rows) {
    const d = businessDate(r.created_at);
    n.set(d, (n.get(d) || 0) + 1);
  }
  return [...n].map(([date, count]) => ({ date, n: count }));
}

router.get('/', async (c) => {
  await audit.seedHistory();
  const since = `-${DAYS_BACK} days`;
  const [check, audits, pages, changes, visitors, enquiries, repo] = await Promise.all([
    get(`SELECT finished_at, ok, message FROM job_runs WHERE job = 'website' ORDER BY id DESC LIMIT 1`),
    all(`SELECT checked_at, pages, files, score, issues, detail FROM (SELECT * FROM site_audits ORDER BY id DESC LIMIT 120) ORDER BY id`),
    all(`SELECT path, status, title, description, h1, words, score, issues, first_seen, changed_at FROM site_pages WHERE gone_at IS NULL ORDER BY path`),
    all(`SELECT s.id, s.at, s.source, s.kind, s.path, s.title, s.detail, s.ref, s.url, s.created_by, u.full_name AS created_by_name
           FROM site_changes s LEFT JOIN users u ON u.id = s.created_by
          ORDER BY s.at DESC, s.id DESC LIMIT 1000`),
    all(`SELECT date, users FROM web_daily WHERE date >= date('now', ?) ORDER BY date`, since),
    all(`SELECT created_at FROM customer_activities WHERE kind = 'form' AND created_at >= datetime('now', ?) ORDER BY created_at`, since),
    keys.keySource(audit.REPO_KEY),
  ]);
  return c.json({
    site: website.siteOrigin(),
    checked: check || null,
    issue_labels: Object.fromEntries(Object.entries(audit.ISSUES).map(([k, v]) => [k, v.label])),
    audits,
    pages: pages.map((p) => ({ ...p, issues: parse(p.issues, []) })),
    changes,
    visitors,
    enquiries: byDay(enquiries),
    repo: { name: audit.REPO, connected: repo },
  });
});

// A person's note of what they changed on the website, and why. Editing, a
// field left out keeps what the note had.
function noteOf(b, had = {}) {
  if (!isStr(b.title)) throw badReq('Say what changed');
  if (b.title.trim().length > 200) throw badReq('Keep “What changed” to one line (200 characters)');
  const day = b.day ?? (had.at ? String(had.at).slice(0, 10) : today());
  // Tomorrow in California is already today further east.
  if (!isDate(day) || day > addDays(today(), 1)) throw badReq('The date must be today or earlier');
  const detail = typeof b.detail === 'string' ? b.detail.trim().slice(0, 2000) : (had.detail ?? '');
  let path = typeof b.path === 'string' ? b.path.trim() : (had.path ?? '');
  if (path) {
    // A full address on the website comes down to its path.
    try { if (/^https?:\/\//i.test(path)) path = new URL(path).pathname; } catch { /* kept as typed */ }
    if (!path.startsWith('/')) path = `/${path}`;
    if (path.length > 300 || /\s/.test(path)) throw badReq('The page is the part of its address after the domain, like /industries/glass');
  }
  // Noon in California that day, as UTC: the same date wherever it is read.
  return { at: `${day} 19:00:00`, title: b.title.trim().replace(/\s+/g, ' '), detail: detail || null, path: path || null };
}

router.post('/notes', async (c) => {
  const n = noteOf(await c.req.json().catch(() => ({})));
  const r = await run(
    `INSERT INTO site_changes (at, source, kind, path, title, detail, created_by) VALUES (?, 'note', 'note', ?, ?, ?, ?)`,
    n.at, n.path, n.title, n.detail, c.get('user').id
  );
  return c.json({ id: r.lastInsertRowid }, 201);
});

router.put('/notes/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const user = c.get('user');
  const had = await get(`SELECT created_by, at, detail, path FROM site_changes WHERE id = ? AND source = 'note'`, id);
  if (!had) throw new ApiError(404, 'Not found');
  if (had.created_by !== user.id && !['manager', 'admin'].includes(user.role)) throw new ApiError(403, 'Only whoever wrote a note, or a manager, can change it');
  const n = noteOf(await c.req.json().catch(() => ({})), had);
  await run(`UPDATE site_changes SET at = ?, path = ?, title = ?, detail = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
    n.at, n.path, n.title, n.detail, user.id, sqlNow(), id);
  return c.json({ ok: true });
});

// The read-only token for the website's repository: set, replaced or removed
// here; never sent back.
router.put('/repo-token', requireRole('manager'), async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const token = typeof b.token === 'string' ? b.token.trim() : '';
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) throw badReq('Paste a GitHub token (it starts github_pat_)');
  await keys.setKey(audit.REPO_KEY, token, c.get('user').id);
  return c.json({ ok: true });
});

router.delete('/repo-token', requireRole('manager'), async (c) => {
  if (currentEnv()[keys.ENV_NAME[audit.REPO_KEY]]) throw badReq('This token is set on the server, not in the app');
  await keys.clearKey(audit.REPO_KEY);
  return c.json({ ok: true });
});
