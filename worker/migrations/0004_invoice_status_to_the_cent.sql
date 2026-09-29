-- Migration 0004 (WP-4a): money to the cent. An invoice's total is now the sum
-- of its lines each rounded to the cent (what the PDF prints and QuickBooks is
-- given), and it is paid when the payments come within half a cent of that.
-- Until now the unrounded line maths decided, so an invoice paid to the
-- printed figure could sit "partial" for ever over a fraction of a cent.
--
-- Re-rate every invoice once with the same CASE the Worker now uses
-- (services.js INVOICE_STATUS_CASE). Void invoices keep their status. Running
-- this again changes nothing: it computes the status from the lines and the
-- payments, which it does not touch.
UPDATE invoices SET status = CASE
  WHEN (SELECT IFNULL(SUM(ROUND(quantity * unit_price, 2)), 0) FROM invoice_items WHERE invoice_id = invoices.id) > 0
   AND (SELECT IFNULL(SUM(amount), 0) FROM payments WHERE invoice_id = invoices.id)
       >= (SELECT IFNULL(SUM(ROUND(quantity * unit_price, 2)), 0) FROM invoice_items WHERE invoice_id = invoices.id) - 0.005
    THEN 'paid'
  WHEN (SELECT IFNULL(SUM(amount), 0) FROM payments WHERE invoice_id = invoices.id) > 0 THEN 'partial'
  ELSE 'unpaid' END
WHERE status != 'void';
