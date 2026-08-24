-- Go-live wipe: removes ALL rows (practice data included) so seed-real.sql
-- can load into an empty database. Child tables first so foreign keys never
-- dangle mid-batch. D1 Time Travel can restore the pre-wipe state for 30 days.
DELETE FROM expense_approvals;
DELETE FROM expenses;
DELETE FROM budgets;
DELETE FROM payments;
DELETE FROM invoice_items;
DELETE FROM invoices;
DELETE FROM shipments;
DELETE FROM order_items;
DELETE FROM orders;
DELETE FROM production_records;
DELETE FROM stock_movements;
DELETE FROM maintenance_logs;
DELETE FROM equipment;
DELETE FROM customers;
DELETE FROM mine_sites;
DELETE FROM warehouses;
DELETE FROM minerals;
DELETE FROM users;
DELETE FROM sqlite_sequence;
