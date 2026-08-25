-- Update 2026-08-25 — pending migration for the live D1 database.
-- Applied automatically by the deploy pipeline ("Apply data patches" step,
-- runs after schema.sql, before the Worker deploy). The pre-patch state stays
-- restorable for ~30 days via D1 Time Travel. After a successful deploy this
-- file is emptied in a follow-up commit (the established pattern, runs 9/14).
--
-- Contents:
--   A. expenses table rebuild — policy v1.1 columns (is_capital, drafts,
--      submitted_at, late_submission, paid_date) and the 'draft' status.
--   B. Backfills: submitted_at, paid dates for the historical actuals,
--      is_capital on the equipment PURCHASES among them.
--   C. Recorded data corrections (not silent edits — each appends an
--      ADJUSTMENT note): the disputed LSI "other" charge held as pending.
--      April "Office, computer, software" $4,980 stays recorded as-is
--      (confirmed with management 2026-08-25).
--   D. expense_approvals.escalated · per-site budgets with source status /
--      source note (the four unsourced caps become "Needs a number"
--      placeholders — confirmed with management 2026-08-25) · site codes ·
--      invoice site scoping.
--   E. Plan module seed for CA-STK-01 (site inputs, markets, FOB obligation)
--      and the Phase 2 buildout intake: DRAFT capital expenses for Shane plus
--      the equipment schedule linked to them.

PRAGMA defer_foreign_keys = true;

-- ---- A. expenses rebuild ----------------------------------------------------
CREATE TABLE expenses_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_number TEXT NOT NULL UNIQUE,
  date TEXT NOT NULL,
  vendor TEXT,
  category TEXT NOT NULL CHECK (category IN ('Equipment','FOB & Freight','Processing Supplies','Marketing','Travel & Entertainment','Other Operating')),
  amount REAL,
  is_capital INTEGER NOT NULL DEFAULT 0,
  purpose TEXT NOT NULL,
  site_code TEXT NOT NULL DEFAULT 'CA-STK-01',
  receipt_ref TEXT,
  source_status TEXT CHECK (source_status IN ('confirmed','estimate','needs_number')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('draft','pending','approved','rejected')),
  submitted_by INTEGER NOT NULL REFERENCES users(id),
  submitted_at TEXT,
  late_submission INTEGER NOT NULL DEFAULT 0,
  paid_date TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (status = 'draft' OR (vendor IS NOT NULL AND amount IS NOT NULL))
);
INSERT INTO expenses_new (id, expense_number, date, vendor, category, amount, purpose, site_code, receipt_ref, status, submitted_by, submitted_at, decided_at, created_at)
  SELECT id, expense_number, date, vendor, category, amount, purpose, site_code, receipt_ref, status, submitted_by, created_at, decided_at, created_at FROM expenses;
DROP TABLE expenses;
ALTER TABLE expenses_new RENAME TO expenses;
CREATE INDEX IF NOT EXISTS idx_expenses_month ON expenses(category, date);
CREATE INDEX IF NOT EXISTS idx_expenses_site ON expenses(site_code, date);

-- ---- B. backfills on the historical actuals --------------------------------
-- Their expense dates ARE payment dates (entered from the payment schedules).
UPDATE expenses SET paid_date = date WHERE status = 'approved' AND purpose LIKE '%Historical actual%';
-- Equipment PURCHASES among the actuals (rentals/leases stay is_capital = 0):
-- the rotary dryer installments and the hopper-auger balance.
UPDATE expenses SET is_capital = 1
 WHERE category = 'Equipment' AND (vendor = 'Dryer supplier' OR vendor = 'American River');

-- ---- C. recorded data corrections ------------------------------------------
-- EXP-2026-0048 — LSI "other" charges $9,115.20, disputed: held as PENDING
-- until the revised LSI invoice arrives (expected: $7,963.20 removed and each
-- charge re-itemized). Flagged in the July payment-schedule view via its
-- "Held" section. The adjustment is recorded on the entry itself.
UPDATE expenses
   SET status = 'pending', decided_at = NULL, paid_date = NULL,
       purpose = purpose || ' — ADJUSTMENT 2026-08-25: reverted to pending, held for the revised LSI invoice (removes $7,963.20; charges re-itemized). Re-approve against the corrected invoice.'
 WHERE expense_number = 'EXP-2026-0048';
-- EXP-2026-0047 — the $6,000 LSI line is confirmed as RENTAL of two
-- conveyors, Bobcat and generator (not capital); the revised invoice will
-- carry it as an itemized rental line.
UPDATE expenses
   SET is_capital = 0,
       purpose = purpose || ' — NOTE 2026-08-25: confirmed as rental (not capital); will appear itemized on the revised LSI invoice.'
 WHERE expense_number = 'EXP-2026-0047';
-- April "Office, computer, software" $4,980 (EXP-2026-0008): stays recorded
-- at $4,980 per management decision 2026-08-25 (source cell was mis-typed
-- text and dropped from the sheet's own total; the payment was real).

-- ---- D. approvals, budgets, sites, invoices --------------------------------
ALTER TABLE expense_approvals ADD COLUMN escalated INTEGER NOT NULL DEFAULT 0;

CREATE TABLE budgets_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL DEFAULT 'CA-STK-01',
  category TEXT NOT NULL,
  month TEXT NOT NULL,
  amount REAL NOT NULL,
  source_status TEXT NOT NULL DEFAULT 'estimate' CHECK (source_status IN ('confirmed','estimate','needs_number')),
  source_note TEXT,
  UNIQUE (site_code, category, month)
);
INSERT INTO budgets_new (id, site_code, category, month, amount)
  SELECT id, 'CA-STK-01', category, month, amount FROM budgets;
DROP TABLE budgets;
ALTER TABLE budgets_new RENAME TO budgets;

-- Source the two evidenced caps; clear the four unsourced placeholders to
-- "Needs a number" ($0, displayed with a warning, never enforced) until an
-- admin sets real caps — confirmed with management 2026-08-25. The old
-- placeholder value is preserved in the note.
UPDATE budgets SET source_status = 'estimate',
       source_note = 'Operating model allowance pending Shane''s equipment sheet (the $25,000 conveyor proposal vs the $78,000 memo is unresolved).'
 WHERE category = 'Equipment';
UPDATE budgets SET source_status = 'confirmed',
       source_note = 'CEILING(($5,319,323 obligation − $150,000 paid) / 24 months) — Operating Model, Site Inputs H / payment schedules.'
 WHERE category = 'FOB & Freight';
UPDATE budgets SET source_note = 'Cap not set — was a $' || CAST(CAST(amount AS INTEGER) AS TEXT) || ' unsourced placeholder, cleared 2026-08 pending an admin-set cap.',
       amount = 0, source_status = 'needs_number'
 WHERE category IN ('Processing Supplies', 'Marketing', 'Travel & Entertainment', 'Other Operating');

ALTER TABLE mine_sites ADD COLUMN code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_mine_sites_code ON mine_sites(code);
UPDATE mine_sites SET code = 'CA-STK-01' WHERE name = 'Stockton Processing Facility';

ALTER TABLE invoices ADD COLUMN site_code TEXT NOT NULL DEFAULT 'CA-STK-01';

-- ---- E. Plan module seed (CA-STK-01) + Phase 2 intake ----------------------
-- The tables themselves are created by schema.sql earlier in the pipeline;
-- CREATE IF NOT EXISTS here keeps the patch self-contained.
CREATE TABLE IF NOT EXISTS site_inputs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL,
  input_key TEXT NOT NULL,
  value TEXT,
  unit TEXT,
  source_status TEXT NOT NULL DEFAULT 'needs_number' CHECK (source_status IN ('confirmed','estimate','needs_number')),
  source_note TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (site_code, input_key)
);
CREATE TABLE IF NOT EXISTS site_markets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL,
  market TEXT NOT NULL,
  pct_tons REAL NOT NULL DEFAULT 0,
  price_per_ton REAL,
  source_status TEXT NOT NULL DEFAULT 'needs_number' CHECK (source_status IN ('confirmed','estimate','needs_number')),
  source_note TEXT,
  UNIQUE (site_code, market)
);
CREATE TABLE IF NOT EXISTS equipment_schedule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL,
  item TEXT NOT NULL,
  planned_month TEXT,
  cost REAL,
  source_status TEXT NOT NULL DEFAULT 'needs_number' CHECK (source_status IN ('confirmed','estimate','needs_number')),
  source_note TEXT,
  expense_id INTEGER REFERENCES expenses(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_equipment_schedule_site ON equipment_schedule(site_code);
CREATE TABLE IF NOT EXISTS site_obligations (
  site_code TEXT PRIMARY KEY,
  fob_cargo_total REAL NOT NULL DEFAULT 0,
  ocean_freight_total REAL NOT NULL DEFAULT 0,
  source_status TEXT NOT NULL DEFAULT 'needs_number' CHECK (source_status IN ('confirmed','estimate','needs_number')),
  source_note TEXT
);

INSERT OR IGNORE INTO site_inputs (site_code, input_key, value, unit, source_status, source_note) VALUES
  ('CA-STK-01', 'opening_run_rate', '1500', 't/month', 'confirmed', 'GEO invoices Apr–Jun 2026 (1,500 t/month at $260/t).'),
  ('CA-STK-01', 'target_run_rate', '3000', 't/month', 'confirmed', 'Business plan v1.1 / operating model target.'),
  ('CA-STK-01', 'ramp_begins_month', '2026-11', 'month', 'estimate', 'Business plan phases: Phase 2 (package & scale) in months 4–6.'),
  ('CA-STK-01', 'target_reached_month', '2027-06', 'month', 'estimate', 'Business plan: full ramp by mid-2027.'),
  ('CA-STK-01', 'inventory_build', '200', 't/month', 'estimate', 'Operating model working assumption.'),
  ('CA-STK-01', 'pct_bags_50lb', '20', '%', 'estimate', 'Scenario B target mix: 600 t of 3,000 t.'),
  ('CA-STK-01', 'pct_super_sacks', '25', '%', 'estimate', 'Scenario B target mix: 750 t of 3,000 t.'),
  ('CA-STK-01', 'pct_bulk', '55', '%', 'estimate', 'Scenario B target mix: 1,500 t GEO base load; remainder held as bulk/fines.'),
  ('CA-STK-01', 'weight_50lb_bag', '50', 'lb', 'confirmed', 'Product definition — 50 lb poly bag, 40 bags per short ton.'),
  ('CA-STK-01', 'weight_super_sack', '2000', 'lb', 'estimate', 'Catalog lists ~1 t sacks — confirm actual fill weight.'),
  ('CA-STK-01', 'cargo_tonnage_on_hand', '32850', 't', 'estimate', 'April schedule: $44,676 unloading at $1.36/t ≈ 32,850 t discharged; survey adjustment pending.'),
  ('CA-STK-01', 'cost_unloading_stacking', '1.36', '$/t', 'confirmed', 'April payment schedule — LSI unloading & stacking at $1.36/t.'),
  ('CA-STK-01', 'cost_super_sack_filling', '10.00', '$/t', 'confirmed', 'LSI filling line — $10/t (576 t in June: $5,760, 7/15 schedule).'),
  ('CA-STK-01', 'cost_inbound_outbound', '4.00', '$/t', 'confirmed', 'July schedule — LSI inbound/outbound handling at $4.00/t.'),
  ('CA-STK-01', 'cost_50lb_bagging', NULL, '$/t', 'needs_number', 'No quote — carried at zero in the core model; a CRITICAL open check.'),
  ('CA-STK-01', 'cost_cargo_commission', '1.64', '$/t', 'estimate', 'DMCT $54,000 total over ~32,850 t ≈ $1.64/t.');

INSERT OR IGNORE INTO site_markets (site_code, market, pct_tons, price_per_ton, source_status, source_note) VALUES
  ('CA-STK-01', 'GEO (bulk offtake)', 100, 260, 'confirmed', 'Invoices 2026003–2026006 — 1,500 t/month at $260/t ($240/t in April).'),
  ('CA-STK-01', 'Agriculture', 0, NULL, 'needs_number', 'OMRI application filed; no evidenced price.'),
  ('CA-STK-01', 'Construction', 0, NULL, 'needs_number', 'No evidenced price.'),
  ('CA-STK-01', 'Industrial', 0, NULL, 'needs_number', 'Water-treatment / industrial channel; no evidenced price.'),
  ('CA-STK-01', 'Retail 50 lb', 0, NULL, 'needs_number', 'No quoted bag price — $8.50–12.00/bag wholesale is the model''s unverified range.');

INSERT OR IGNORE INTO site_obligations (site_code, fob_cargo_total, ocean_freight_total, source_status, source_note) VALUES
  ('CA-STK-01', 3077040, 2242283, 'confirmed', 'FOB cargo $3,077,040 + ocean freight $2,242,283 = $5,319,323 landed obligation (payment schedules / operating model).');

-- Phase 2 buildout intake: DRAFT capital expenses (not submitted — Shane
-- completes them when his equipment sheet arrives) plus the equipment
-- schedule rows linked to them by receipt_ref. Expense numbers continue the
-- live sequence.
INSERT INTO expenses (expense_number, date, vendor, category, amount, is_capital, purpose, site_code, receipt_ref, source_status, status, submitted_by)
  SELECT 'EXP-2026-' || substr('000' || (SELECT IFNULL(MAX(CAST(substr(expense_number, -4) AS INTEGER)), 0) + 1 FROM expenses WHERE expense_number LIKE 'EXP-2026-%'), -4),
         date('now'), 'PA Conveyor Supplier', 'Equipment', 18000, 1,
         'Two new conveyors to replace the $6,000/mo LSI rental — itemized $25,000 proposal (incl. shipping); pays back in ~4 months and supports the 3,000 t/mo buildout.',
         'CA-STK-01', 'PH2-CONV', 'estimate', 'draft', (SELECT id FROM users WHERE username = 'shane');
INSERT INTO expenses (expense_number, date, vendor, category, amount, is_capital, purpose, site_code, receipt_ref, source_status, status, submitted_by)
  SELECT 'EXP-2026-' || substr('000' || (SELECT IFNULL(MAX(CAST(substr(expense_number, -4) AS INTEGER)), 0) + 1 FROM expenses WHERE expense_number LIKE 'EXP-2026-%'), -4),
         date('now'), 'Freight carrier (TBD)', 'Equipment', 7000, 1,
         'Freight for the two conveyors from the PA supplier — estimate from the $25,000 itemized proposal.',
         'CA-STK-01', 'PH2-CONVFRT', 'estimate', 'draft', (SELECT id FROM users WHERE username = 'shane');
INSERT INTO expenses (expense_number, date, vendor, category, amount, is_capital, purpose, site_code, receipt_ref, source_status, status, submitted_by)
  SELECT 'EXP-2026-' || substr('000' || (SELECT IFNULL(MAX(CAST(substr(expense_number, -4) AS INTEGER)), 0) + 1 FROM expenses WHERE expense_number LIKE 'EXP-2026-%'), -4),
         date('now'), NULL, 'Equipment', NULL, 1,
         'Bag house — dust control required at higher throughput; no quote yet, Shane''s equipment sheet to supply figure.',
         'CA-STK-01', 'PH2-BAGHOUSE', 'needs_number', 'draft', (SELECT id FROM users WHERE username = 'shane');
INSERT INTO expenses (expense_number, date, vendor, category, amount, is_capital, purpose, site_code, receipt_ref, source_status, status, submitted_by)
  SELECT 'EXP-2026-' || substr('000' || (SELECT IFNULL(MAX(CAST(substr(expense_number, -4) AS INTEGER)), 0) + 1 FROM expenses WHERE expense_number LIKE 'EXP-2026-%'), -4),
         date('now'), NULL, 'Equipment', NULL, 1,
         'Automated bagging system (super sacks) — resolves the $25,000 proposal vs $78,000 memo; no verified quote yet.',
         'CA-STK-01', 'PH2-BAGSYS', 'needs_number', 'draft', (SELECT id FROM users WHERE username = 'shane');
INSERT INTO expenses (expense_number, date, vendor, category, amount, is_capital, purpose, site_code, receipt_ref, source_status, status, submitted_by)
  SELECT 'EXP-2026-' || substr('000' || (SELECT IFNULL(MAX(CAST(substr(expense_number, -4) AS INTEGER)), 0) + 1 FROM expenses WHERE expense_number LIKE 'EXP-2026-%'), -4),
         date('now'), NULL, 'Equipment', NULL, 1,
         '50 lb bagging line — carried at zero in the core model (CRITICAL open check); no quote yet.',
         'CA-STK-01', 'PH2-50LB', 'needs_number', 'draft', (SELECT id FROM users WHERE username = 'shane');
INSERT INTO expenses (expense_number, date, vendor, category, amount, is_capital, purpose, site_code, receipt_ref, source_status, status, submitted_by)
  SELECT 'EXP-2026-' || substr('000' || (SELECT IFNULL(MAX(CAST(substr(expense_number, -4) AS INTEGER)), 0) + 1 FROM expenses WHERE expense_number LIKE 'EXP-2026-%'), -4),
         date('now'), NULL, 'Equipment', NULL, 1,
         'Palletizer for the 50 lb channel — no quote yet; Shane''s equipment sheet to supply figure.',
         'CA-STK-01', 'PH2-PAL', 'needs_number', 'draft', (SELECT id FROM users WHERE username = 'shane');

INSERT INTO equipment_schedule (site_code, item, planned_month, cost, source_status, source_note, expense_id) VALUES
  ('CA-STK-01', '2× new conveyors', '2026-09', 18000, 'estimate', 'Phase 2 buildout intake — completed from Shane''s equipment sheet on arrival.', (SELECT id FROM expenses WHERE receipt_ref = 'PH2-CONV')),
  ('CA-STK-01', 'Shipping of conveyors from PA', '2026-09', 7000, 'estimate', 'Phase 2 buildout intake — completed from Shane''s equipment sheet on arrival.', (SELECT id FROM expenses WHERE receipt_ref = 'PH2-CONVFRT')),
  ('CA-STK-01', 'Bag house', NULL, NULL, 'needs_number', 'Phase 2 buildout intake — completed from Shane''s equipment sheet on arrival.', (SELECT id FROM expenses WHERE receipt_ref = 'PH2-BAGHOUSE')),
  ('CA-STK-01', 'Automated bagging system (super sacks)', NULL, NULL, 'needs_number', 'Phase 2 buildout intake — completed from Shane''s equipment sheet on arrival.', (SELECT id FROM expenses WHERE receipt_ref = 'PH2-BAGSYS')),
  ('CA-STK-01', '50 lb bagging line', NULL, NULL, 'needs_number', 'Phase 2 buildout intake — completed from Shane''s equipment sheet on arrival.', (SELECT id FROM expenses WHERE receipt_ref = 'PH2-50LB')),
  ('CA-STK-01', 'Palletizer', NULL, NULL, 'needs_number', 'Phase 2 buildout intake — completed from Shane''s equipment sheet on arrival.', (SELECT id FROM expenses WHERE receipt_ref = 'PH2-PAL'));
