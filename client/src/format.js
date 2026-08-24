const numFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const moneyCompactFmt = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
});

export const fmtNum = (n) => numFmt.format(n ?? 0);
export const fmtQty = (n, unit = 't') => `${numFmt.format(n ?? 0)} ${unit}`;
export const fmtMoney = (n) => moneyFmt.format(n ?? 0);
export const fmtMoneyCompact = (n) => moneyCompactFmt.format(n ?? 0);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Dates are stored as YYYY-MM-DD strings; format from parts to avoid timezone shifts.
export function fmtDate(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function monthLabel(ym) {
  const [, m] = String(ym).split('-').map(Number);
  return MONTHS[(m || 1) - 1];
}

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
