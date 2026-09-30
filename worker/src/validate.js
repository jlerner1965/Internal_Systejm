import { ApiError } from './services.js';

// In the Hono port, validation failures throw; the app-level error handler
// renders them as { error } JSON with the right status.
export function badReq(msg) {
  return new ApiError(400, msg);
}

export const isStr = (v) => typeof v === 'string' && v.trim() !== '';
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const isPos = (v) => isNum(v) && v > 0;
export const isNonNeg = (v) => isNum(v) && v >= 0;
export const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const isId = (v) => Number.isInteger(v) && v > 0;
export const isMonth = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/**
 * A billing address as it prints on quotes and invoices (WP-10): text, at
 * most 8 lines and 400 characters, trimmed at the ends. Missing stays
 * missing; anything but text is refused.
 */
export function billingAddress(v) {
  if (v == null) return undefined;
  if (typeof v !== 'string') throw badReq('The billing address is text, one address line per line');
  const t = v.trim();
  if (t.length > 400 || t.split('\n').filter((l) => l.trim()).length > 8) throw badReq('Keep the billing address to 8 lines and 400 characters');
  return t;
}

// ---- dates: the business runs on California time ------------------------------
// The server's clock is UTC, which after 5pm Pacific (4pm in winter) is already
// tomorrow: an order fulfilled that evening, an invoice's due date, a sample's
// "late" flag or a domain's "expires today" would all land a day ahead. Every
// business date comes from here. Timestamps (created_at and the like) stay in
// UTC, as SQLite writes them; the browser shows them in local time.
const BUSINESS_TIME_ZONE = 'America/Los_Angeles';
const clockParts = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const partsAt = (ms) => Object.fromEntries(clockParts.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
const ymdAt = (ms) => {
  const p = partsAt(ms);
  return `${p.year}-${p.month}-${p.day}`;
};

/** Today's date in California, YYYY-MM-DD. */
export function today() {
  return ymdAt(Date.now());
}

/** The California date of a stored value: a date passes through; a UTC timestamp ("2026-09-28 00:30:00") becomes the day it was in California ("2026-09-27"). */
export function businessDate(value) {
  const s = String(value ?? '');
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) return s.slice(0, 10);
  const ms = Date.parse(s.replace(' ', 'T') + (/(Z|[+-]\d{2}:?\d{2})$/i.test(s) ? '' : 'Z'));
  return Number.isFinite(ms) ? ymdAt(ms) : s.slice(0, 10);
}

/** The instant California's day began on this date (epoch ms). */
export function startOfBusinessDay(ymd) {
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number);
  // Read the offset at 08:00 UTC, which is 00:00 or 01:00 that same California
  // day whatever daylight saving is doing (it changes at 2am).
  const probe = Date.UTC(y, m - 1, d, 8);
  if (!Number.isFinite(probe)) return NaN;
  const p = partsAt(probe);
  const offset = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - probe;
  return Date.UTC(y, m - 1, d) - offset;
}

/** California's clock at an instant: its date, weekday (0 Sunday … 6 Saturday) and hour. */
export function businessClock(ms = Date.now()) {
  const p = partsAt(ms);
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, weekday: new Date(`${date}T00:00:00Z`).getUTCDay(), hour: Number(p.hour) % 24 };
}

/** The instant n business days (Monday to Friday, in California) after another: a day that lands on a weekend does not count. */
export function businessDaysAfter(ms, n) {
  let t = ms;
  for (let left = n; left > 0;) {
    t += 86400000;
    const { weekday } = businessClock(t);
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return t;
}

/** A date plus (or minus) whole days. */
export function addDays(ymd, days) {
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// The shape datetime('now') writes, so a row stamped in code reads like one
// stamped by a column default.
export const sqlNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// A web address people will click. Anything stored as a link is rendered as
// <a href>, so the scheme is checked rather than trusted: a javascript: or
// data: link would run in the browser of whoever clicks it. Parsing with URL,
// not a regex, reads the scheme the way a browser will. A pasted
// "docs.google.com/…" with no scheme is taken as https. Returns the URL, or
// null when it is not a web address; callers refuse one carrying a login.
export function parseLink(input) {
  let s = String(input).trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
}

export async function readBody(c) {
  return c.req.json().catch(() => ({}));
}
