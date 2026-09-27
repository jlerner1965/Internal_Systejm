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

export function today() {
  return new Date().toISOString().slice(0, 10);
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
