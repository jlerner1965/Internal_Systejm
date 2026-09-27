// The asset locker: every domain AragoCor owns, and links to where things live
// — the RFP tracker, the audit history, the shared drive. It is master data
// like warehouses or customers (anyone may look, a manager keeps it), so it
// rides the same CRUD factory. Mirrored for the Worker in
// worker/src/routes/locker.js.
const { crudRouter } = require('./masters');
const { bad, isStr, isDate } = require('../validate');

// A domain that will not renew by itself is flagged this many days before it
// expires: time enough to renew, not so early that the warning becomes wallpaper.
const RENEWAL_WINDOW_DAYS = 30;

// The shape datetime('now') writes, so an edited row reads like a new one.
const sqlNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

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

// Every link is rendered as <a href>, so the scheme is checked here rather than
// trusted: a javascript: or data: link would run in the browser of whoever
// clicks it. Parsing with URL rather than a regex reads the scheme the way a
// browser will. A pasted "docs.google.com/…" with no scheme is taken as https.
function parseLink(input) {
  let s = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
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
const domains = crudRouter({
  table: 'domains',
  listSql: `SELECT d.*, u.full_name AS updated_by_name,
              CAST(julianday(d.expires_on) - julianday(date('now')) AS INTEGER) AS days_left,
              CASE
                WHEN d.expires_on IS NULL THEN 'unknown'
                WHEN d.expires_on < date('now') THEN CASE d.auto_renew WHEN 1 THEN 'check' ELSE 'expired' END
                WHEN d.auto_renew = 0 AND d.expires_on <= date('now', '+${RENEWAL_WINDOW_DAYS} days') THEN 'due'
                ELSE 'ok'
              END AS renewal
            FROM domains d LEFT JOIN users u ON u.id = d.updated_by
            ORDER BY d.domain`,
  conflict: 'That domain is already in the locker',
  parse(b, res, req) {
    if (!isStr(b.domain)) return bad(res, 'Domain is required');
    const domain = normalizeDomain(b.domain);
    if (!domain) return bad(res, 'Enter a domain name like aragocorminerals.com');
    if (b.expires_on != null && b.expires_on !== '' && !isDate(b.expires_on)) {
      return bad(res, 'Expiry date must be a date (YYYY-MM-DD)');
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
      updated_by: req.user.id,
      updated_at: sqlNow(),
    };
  },
});

// ---- links ------------------------------------------------------------------
const links = crudRouter({
  table: 'asset_links',
  listSql: `SELECT l.*, u.full_name AS updated_by_name
            FROM asset_links l LEFT JOIN users u ON u.id = l.updated_by
            ORDER BY l.category COLLATE NOCASE, l.title COLLATE NOCASE`,
  parse(b, res, req) {
    if (!isStr(b.title)) return bad(res, 'Title is required');
    if (!isStr(b.url)) return bad(res, 'Link is required');
    const url = parseLink(b.url);
    if (!url) return bad(res, 'Link must be a web address, starting https://');
    // The locker says who holds a login; it never holds one.
    if (url.username || url.password) {
      return bad(res, 'Take the login out of the link — the locker never stores passwords');
    }
    if (!isStr(b.category)) return bad(res, 'Category is required');
    return {
      title: b.title.trim(),
      url: url.href,
      category: b.category.trim().replace(/\s+/g, ' '),
      owner: b.owner?.trim(),
      notes: b.notes?.trim(),
      updated_by: req.user.id,
      updated_at: sqlNow(),
    };
  },
});

module.exports = { domains, links };
