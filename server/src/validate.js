function bad(res, msg) {
  res.status(400).json({ error: msg });
  return null;
}

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPos = (v) => isNum(v) && v > 0;
const isNonNeg = (v) => isNum(v) && v >= 0;
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isId = (v) => Number.isInteger(v) && v > 0;

const isMonth = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

function today() {
  return new Date().toISOString().slice(0, 10);
}

// The shape datetime('now') writes, so a row stamped in code reads like one
// stamped by a column default.
const sqlNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// A web address people will click. Anything stored as a link is rendered as
// <a href>, so the scheme is checked rather than trusted: a javascript: or
// data: link would run in the browser of whoever clicks it. Parsing with URL,
// not a regex, reads the scheme the way a browser will. A pasted
// "docs.google.com/…" with no scheme is taken as https. Returns the URL, or
// null when it is not a web address; callers refuse one carrying a login.
function parseLink(input) {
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

module.exports = { bad, isStr, isNum, isPos, isNonNeg, isDate, isId, isMonth, today, sqlNow, parseLink };
