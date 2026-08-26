-- Update 2026-08-26 — pending migration for the live D1 database.
-- Applied automatically by the deploy pipeline ("Apply data patches" step,
-- runs after schema.sql, before the Worker deploy). The pre-patch state stays
-- restorable for ~30 days via D1 Time Travel. After a successful deploy this
-- file is emptied in a follow-up commit (the established pattern, runs 9/14/19).
--
-- Samples module — existing-table changes only. The four new tables
-- (contacts, samples, sample_documents, sample_followups) arrive via the
-- regenerated schema.sql earlier in the same deploy.
--   A. minerals.standard_grade — 1 = catalog grade, eligible for the ≤ 50 lb
--      sample auto-approval; 0 = specialty/custom grade (always needs an
--      approver). Every current product is a catalog grade, so DEFAULT 1
--      needs no backfill.
--   B. stock_movements source CHECK gains 'sample' (table rebuild — SQLite
--      cannot alter a CHECK in place): sample pulls deduct stock tagged
--      source='sample', so they are never counted as sales.
--   C. customers.pipeline_stage (docs/sample-program.md) — auto-advanced by
--      the samples module (sampling → spec_approved → customer). Backfill:
--      accounts with confirmed/fulfilled orders are customers already.

PRAGMA defer_foreign_keys = true;

-- ---- A. minerals.standard_grade ---------------------------------------------
ALTER TABLE minerals ADD COLUMN standard_grade INTEGER NOT NULL DEFAULT 1;

-- ---- B. stock_movements rebuild ---------------------------------------------
CREATE TABLE stock_movements_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mineral_id INTEGER NOT NULL REFERENCES minerals(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  type TEXT NOT NULL CHECK (type IN ('in','out','adjust')),
  quantity REAL NOT NULL,
  date TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','production','order','transfer','sample')),
  reference TEXT,
  transfer_group TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO stock_movements_new (id, mineral_id, warehouse_id, type, quantity, date, source, reference, transfer_group, notes, created_by, created_at)
  SELECT id, mineral_id, warehouse_id, type, quantity, date, source, reference, transfer_group, notes, created_by, created_at FROM stock_movements;
DROP TABLE stock_movements;
ALTER TABLE stock_movements_new RENAME TO stock_movements;
CREATE INDEX IF NOT EXISTS idx_movements_mw ON stock_movements(mineral_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_movements_date ON stock_movements(date);

-- ---- C. customers.pipeline_stage --------------------------------------------
ALTER TABLE customers ADD COLUMN pipeline_stage TEXT CHECK (pipeline_stage IN ('prospect','sampling','spec_approved','customer'));
UPDATE customers SET pipeline_stage = 'customer'
 WHERE id IN (SELECT DISTINCT customer_id FROM orders WHERE status IN ('confirmed','fulfilled'));
