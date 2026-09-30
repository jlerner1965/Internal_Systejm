-- Migration 0005 (WP-4b): an invoice's documents go void with the invoice.
-- Until now voiding an invoice left its issued PDF live in the register,
-- where it could be emailed or reissued (DATA-4). From this deploy the void
-- route voids them together; this brings invoices voided before it into
-- line. Only documents whose invoice is void, and only those not void
-- already, so running it again changes nothing. Nothing is deleted.
UPDATE documents
   SET status = 'void', voided_at = datetime('now'), voided_by = NULL,
       void_reason = 'Invoice voided before its documents went with it (WP-4b)'
 WHERE doc_type = 'invoice' AND linked_type = 'invoice' AND status != 'void'
   AND linked_id IN (SELECT id FROM invoices WHERE status = 'void');
