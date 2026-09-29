// The money rule, in one place (WP-4a, DATA-2). An invoice's total is the sum
// of its lines each rounded to the cent: what the PDF prints and what
// QuickBooks is given. 21.35 t × $42.15 is $899.90 on paper; it was
// $899.9025 in the database, so paying the printed figure left the invoice
// partial for ever. Every total in SQL uses LINE_TOTAL, and a balance is
// settled when the payments come within half a cent of it.
// Rounds the exact decimal value of the number, the way SQLite's ROUND() does,
// so a figure rounded here agrees with the same figure rounded in SQL.
// Math.round(x * 100) / 100 does not: it multiplies first, which can carry
// 30.25 × 202.42 (6123.204999… as a double) up to 6123.21 while SQL says
// 6123.20, and then the printed total is a cent above the ledger.
export const round2 = (x) => {
  const n = Number(x);
  return n < 0 ? -Number((-n).toFixed(2)) : Number(n.toFixed(2));
};
export const LINE_TOTAL = 'ROUND(quantity * unit_price, 2)';
export const INVOICE_TOTAL = (invoiceRef) => `(SELECT IFNULL(SUM(${LINE_TOTAL}), 0) FROM invoice_items WHERE invoice_id = ${invoiceRef})`;
export const INVOICE_PAID = (invoiceRef) => `(SELECT IFNULL(SUM(amount), 0) FROM payments WHERE invoice_id = ${invoiceRef})`;
export const CENT_TOLERANCE = 0.005;
