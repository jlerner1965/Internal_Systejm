// The money rule, in one place (WP-4a, DATA-2). An invoice's total is the sum
// of its lines each rounded to the cent: what the PDF prints and what
// QuickBooks is given. 21.35 t × $42.15 is $899.90 on paper; it was
// $899.9025 in the database, so paying the printed figure left the invoice
// partial for ever. Every total in SQL uses LINE_TOTAL, and a balance is
// settled when the payments come within half a cent of it.
export const round2 = (x) => Math.round(x * 100) / 100;
export const LINE_TOTAL = 'ROUND(quantity * unit_price, 2)';
export const INVOICE_TOTAL = (invoiceRef) => `(SELECT IFNULL(SUM(${LINE_TOTAL}), 0) FROM invoice_items WHERE invoice_id = ${invoiceRef})`;
export const INVOICE_PAID = (invoiceRef) => `(SELECT IFNULL(SUM(amount), 0) FROM payments WHERE invoice_id = ${invoiceRef})`;
export const CENT_TOLERANCE = 0.005;
