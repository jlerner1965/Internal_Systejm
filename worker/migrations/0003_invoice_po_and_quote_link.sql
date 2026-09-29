-- Migration 0003 (WP-3): an invoice raised from a quote keeps the customer's
-- reference as its PO number, and a link to the quote it came from (instead
-- of a "Converted from quote …" note, which printed on the customer's PDF).
-- Both nullable: existing invoices read as before. The link is a plain
-- column (like documents.linked_id), not a foreign key: invoices export
-- before documents in the backup, and a restore must be able to load them
-- in that order.
ALTER TABLE invoices ADD COLUMN customer_po TEXT;
ALTER TABLE invoices ADD COLUMN quote_document_id INTEGER;
