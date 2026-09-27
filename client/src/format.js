const numFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const moneyCompactFmt = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
});

export const fmtNum = (n) => numFmt.format(n ?? 0);
export const fmtQty = (n, unit = 't') => `${numFmt.format(n ?? 0)} ${unit}`;
export const fmtMoney = (n) => moneyFmt.format(n ?? 0);
export const fmtMoneyCompact = (n) => moneyCompactFmt.format(n ?? 0);

// Whole counts — visitors, clicks. Missing stays a dash, not a zero.
const countFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const countCompactFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
export const fmtCount = (n) => (n == null ? '—' : countFmt.format(n));
// The same on a stat tile: in full up to 9,999, compact past that (12.9K), so
// the value never wraps. Tables keep the exact figure, to check against Google's.
export const fmtCountShort = (n) => (n == null || Math.abs(n) < 10000 ? fmtCount(n) : countCompactFmt.format(n));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// The reader's date for a stored value. Dates (YYYY-MM-DD) pass through as
// they are. Timestamps are stored in UTC, so "2026-09-28 00:30:00" — the
// evening of 27 Sep in California — becomes "2026-09-27".
export function localDate(value) {
  const s = String(value ?? '');
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) return s.slice(0, 10);
  const t = new Date(s.replace(' ', 'T') + (/(Z|[+-]\d{2}:?\d{2})$/i.test(s) ? '' : 'Z'));
  return Number.isNaN(t.getTime()) ? s.slice(0, 10) : ymd(t);
}

// Format from parts, not through Date, so a date never shifts a day.
export function fmtDate(iso) {
  if (!iso) return '—';
  const [y, m, d] = localDate(iso).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function monthLabel(ym) {
  const [, m] = String(ym).split('-').map(Number);
  return MONTHS[(m || 1) - 1];
}

// "2026-09" → "Sep 2026".
export function fmtMonth(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  return y && m ? `${MONTHS[m - 1]} ${y}` : '—';
}

// The calendar month before `ym` ("2026-01" → "2025-12").
export function prevMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function todayISO() {
  return ymd(new Date());
}
