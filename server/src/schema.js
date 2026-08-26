const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','staff')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS minerals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  grade TEXT,
  standard_grade INTEGER NOT NULL DEFAULT 1,
  unit TEXT NOT NULL DEFAULT 't',
  price_per_unit REAL NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  location TEXT,
  capacity REAL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS mine_sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  code TEXT UNIQUE,
  location TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','closed')),
  manager_name TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  country TEXT,
  pipeline_stage TEXT CHECK (pipeline_stage IN ('prospect','sampling','spec_approved','customer')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS equipment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  plate_or_serial TEXT,
  site_id INTEGER REFERENCES mine_sites(id),
  status TEXT NOT NULL DEFAULT 'operational' CHECK (status IN ('operational','maintenance','out_of_service')),
  notes TEXT
);

CREATE TABLE IF NOT EXISTS maintenance_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  description TEXT NOT NULL,
  cost REAL NOT NULL DEFAULT 0,
  performed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stock_movements (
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
CREATE INDEX IF NOT EXISTS idx_movements_mw ON stock_movements(mineral_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_movements_date ON stock_movements(date);

CREATE TABLE IF NOT EXISTS production_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES mine_sites(id),
  mineral_id INTEGER NOT NULL REFERENCES minerals(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  date TEXT NOT NULL,
  quantity REAL NOT NULL,
  grade_note TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','fulfilled','cancelled')),
  order_date TEXT NOT NULL,
  fulfilled_date TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  mineral_id INTEGER NOT NULL REFERENCES minerals(id),
  quantity REAL NOT NULL,
  unit_price REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  order_id INTEGER REFERENCES orders(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  site_code TEXT NOT NULL DEFAULT 'CA-STK-01',
  issue_date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','partial','paid','void')),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  mineral_id INTEGER REFERENCES minerals(id),
  description TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit_price REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  method TEXT,
  reference TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_number TEXT NOT NULL UNIQUE,
  order_id INTEGER REFERENCES orders(id),
  customer_id INTEGER REFERENCES customers(id),
  origin_warehouse_id INTEGER REFERENCES warehouses(id),
  destination TEXT NOT NULL,
  carrier TEXT,
  equipment_id INTEGER REFERENCES equipment(id),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_transit','delivered','cancelled')),
  scheduled_date TEXT NOT NULL,
  dispatched_date TEXT,
  delivered_date TEXT,
  tonnage REAL,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Expenses: vendor/amount are enforced from submission on; a draft (a planning
-- placeholder awaiting real figures, e.g. the Phase 2 intake) may leave them
-- empty. source_status is used on drafts only ('Needs a number' rows have no
-- amount); once submitted the expense is a request, not a planning figure.
CREATE TABLE IF NOT EXISTS expenses (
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
CREATE INDEX IF NOT EXISTS idx_expenses_month ON expenses(category, date);
CREATE INDEX IF NOT EXISTS idx_expenses_site ON expenses(site_code, date);

CREATE TABLE IF NOT EXISTS expense_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  approver_id INTEGER NOT NULL REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
  comment TEXT,
  override INTEGER NOT NULL DEFAULT 0,
  escalated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (expense_id, approver_id)
);

CREATE TABLE IF NOT EXISTS budgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL DEFAULT 'CA-STK-01',
  category TEXT NOT NULL,
  month TEXT NOT NULL,
  amount REAL NOT NULL,
  source_status TEXT NOT NULL DEFAULT 'estimate' CHECK (source_status IN ('confirmed','estimate','needs_number')),
  source_note TEXT,
  UNIQUE (site_code, category, month)
);

CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_type TEXT NOT NULL CHECK (parent_type IN ('expense','invoice')),
  parent_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_attachments_parent ON attachments(parent_type, parent_id);

-- ---- Plan module: the structured planning tables (operating model figures) --
-- Every planning figure carries a source status (confirmed / estimate /
-- needs_number) and a source note saying where the number came from.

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

-- FOB & freight obligation: the two opening totals are the only inputs;
-- drawdown and running balance are computed from approved FOB & Freight
-- expenses for the site.
CREATE TABLE IF NOT EXISTS site_obligations (
  site_code TEXT PRIMARY KEY,
  fob_cargo_total REAL NOT NULL DEFAULT 0,
  ocean_freight_total REAL NOT NULL DEFAULT 0,
  source_status TEXT NOT NULL DEFAULT 'needs_number' CHECK (source_status IN ('confirmed','estimate','needs_number')),
  source_note TEXT
);

-- ---- Samples program (docs/sample-program.md) -------------------------------
-- A sample walks requested → approved → pulled → shipped → closed; rejected is
-- the terminal branch of approval (decline_reason), distinct from a CUSTOMER
-- rejection, which is the outcome 'rejected' with a coded rejection_reason.
-- Accounts are the existing customers table (pipeline_stage advances on
-- sample success); contacts adds named people per account.
-- minerals.standard_grade marks the catalog grades eligible for auto-approval
-- (≤ 50 lb); a pull deducts stock via a movement tagged source='sample' so it
-- never counts as a sale.

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  title TEXT,
  email TEXT,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contacts_customer ON contacts(customer_id);

CREATE TABLE IF NOT EXISTS samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sample_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  contact_id INTEGER REFERENCES contacts(id),
  mineral_id INTEGER NOT NULL REFERENCES minerals(id),
  site_code TEXT NOT NULL DEFAULT 'CA-STK-01',
  segment TEXT NOT NULL DEFAULT 'other' CHECK (segment IN ('aquaculture','ag_poultry','oilfield','water_treatment','filler','cement','other')),
  quantity_lb REAL NOT NULL,
  purpose TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','pulled','shipped','closed')),
  auto_approved INTEGER NOT NULL DEFAULT 0,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  decline_reason TEXT,
  warehouse_id INTEGER REFERENCES warehouses(id),
  lot_no TEXT,
  unit_value REAL,
  pulled_by INTEGER REFERENCES users(id),
  pulled_at TEXT,
  ship_to TEXT,
  carrier TEXT,
  tracking_number TEXT,
  shipped_by INTEGER REFERENCES users(id),
  shipped_at TEXT,
  next_followup_at TEXT,
  outcome TEXT CHECK (outcome IN ('spec_approved','trial_order','rejected','no_response')),
  rejection_reason TEXT CHECK (rejection_reason IN ('spec','price','freight','timing','competitor','other')),
  outcome_notes TEXT,
  order_id INTEGER REFERENCES orders(id),
  closed_by INTEGER REFERENCES users(id),
  closed_at TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_samples_status ON samples(status);
CREATE INDEX IF NOT EXISTS idx_samples_customer ON samples(customer_id);

CREATE TABLE IF NOT EXISTS sample_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sample_id INTEGER NOT NULL REFERENCES samples(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('coa','spec_sheet','sds','other')),
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sample_documents ON sample_documents(sample_id);

CREATE TABLE IF NOT EXISTS sample_followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sample_id INTEGER NOT NULL REFERENCES samples(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'call' CHECK (method IN ('call','email','visit','other')),
  summary TEXT NOT NULL,
  next_followup_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sample_followups ON sample_followups(sample_id);
`;

// ---- in-place upgrade of pre-Plan-module databases --------------------------
// Fresh databases get the full shape from SCHEMA above. Databases created
// before this update (a persistent Express deployment, or the live D1 — which
// runs the SQL equivalent of this in worker/patches/) are upgraded here.
// Every step is idempotent: it checks for the column before touching anything.

function hasColumn(db, table, column) {
  return !!db.prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`).get(table, column);
}

function migrate(db) {
  if (!hasColumn(db, 'expenses', 'is_capital')) {
    // The status CHECK gains 'draft' and vendor/amount become draft-nullable,
    // so the table is rebuilt. submitted_at backfills from created_at (every
    // pre-upgrade expense was submitted the moment it was created).
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`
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
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }
  if (!hasColumn(db, 'expense_approvals', 'escalated')) {
    db.exec('ALTER TABLE expense_approvals ADD COLUMN escalated INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn(db, 'budgets', 'site_code')) {
    // UNIQUE(category, month) becomes UNIQUE(site_code, category, month).
    db.exec(`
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
    `);
  }
  if (!hasColumn(db, 'mine_sites', 'code')) {
    db.exec('ALTER TABLE mine_sites ADD COLUMN code TEXT');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_mine_sites_code ON mine_sites(code)');
    db.exec(`UPDATE mine_sites SET code = 'CA-STK-01' WHERE name LIKE 'Stockton%'`);
  }
  if (!hasColumn(db, 'invoices', 'site_code')) {
    db.exec(`ALTER TABLE invoices ADD COLUMN site_code TEXT NOT NULL DEFAULT 'CA-STK-01'`);
  }
  if (!hasColumn(db, 'minerals', 'standard_grade')) {
    db.exec('ALTER TABLE minerals ADD COLUMN standard_grade INTEGER NOT NULL DEFAULT 1');
  }
  const movementsSql =
    db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'stock_movements'`).get()?.sql || '';
  if (!movementsSql.includes("'sample'")) {
    // The source CHECK gains 'sample' (sample pulls deduct stock without
    // counting as sales), so the table is rebuilt — SQLite cannot alter a
    // CHECK in place. Mirrored for the live D1 in worker/patches/live.sql.
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`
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
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }
  if (!hasColumn(db, 'samples', 'segment')) {
    // Spec alignment (docs/sample-program.md): market segment and ship-to on
    // the sample, and the customer-rejection outcome model — outcome enum
    // spec_approved/trial_order/rejected/no_response with a coded
    // rejection_reason; the approver-decline text moves to decline_reason.
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`
      CREATE TABLE samples_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sample_no TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        contact_id INTEGER REFERENCES contacts(id),
        mineral_id INTEGER NOT NULL REFERENCES minerals(id),
        site_code TEXT NOT NULL DEFAULT 'CA-STK-01',
        segment TEXT NOT NULL DEFAULT 'other' CHECK (segment IN ('aquaculture','ag_poultry','oilfield','water_treatment','filler','cement','other')),
        quantity_lb REAL NOT NULL,
        purpose TEXT,
        status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','pulled','shipped','closed')),
        auto_approved INTEGER NOT NULL DEFAULT 0,
        approved_by INTEGER REFERENCES users(id),
        approved_at TEXT,
        decline_reason TEXT,
        warehouse_id INTEGER REFERENCES warehouses(id),
        lot_no TEXT,
        unit_value REAL,
        pulled_by INTEGER REFERENCES users(id),
        pulled_at TEXT,
        ship_to TEXT,
        carrier TEXT,
        tracking_number TEXT,
        shipped_by INTEGER REFERENCES users(id),
        shipped_at TEXT,
        next_followup_at TEXT,
        outcome TEXT CHECK (outcome IN ('spec_approved','trial_order','rejected','no_response')),
        rejection_reason TEXT CHECK (rejection_reason IN ('spec','price','freight','timing','competitor','other')),
        outcome_notes TEXT,
        order_id INTEGER REFERENCES orders(id),
        closed_by INTEGER REFERENCES users(id),
        closed_at TEXT,
        notes TEXT,
        created_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO samples_new (id, sample_no, customer_id, contact_id, mineral_id, site_code, segment, quantity_lb, purpose, status, auto_approved, approved_by, approved_at, decline_reason, warehouse_id, lot_no, unit_value, pulled_by, pulled_at, ship_to, carrier, tracking_number, shipped_by, shipped_at, next_followup_at, outcome, rejection_reason, outcome_notes, order_id, closed_by, closed_at, notes, created_by, created_at)
        SELECT id, sample_no, customer_id, contact_id, mineral_id, site_code, 'other', quantity_lb, purpose, status, auto_approved, approved_by, approved_at, rejection_reason, warehouse_id, lot_no, unit_value, pulled_by, pulled_at, NULL, carrier, tracking_number, shipped_by, shipped_at, next_followup_at,
               CASE outcome WHEN 'converted' THEN 'trial_order' WHEN 'declined' THEN 'rejected' ELSE outcome END,
               CASE WHEN outcome = 'declined' THEN 'other' ELSE NULL END,
               outcome_notes, order_id, closed_by, closed_at, notes, created_by, created_at
        FROM samples;
      DROP TABLE samples;
      ALTER TABLE samples_new RENAME TO samples;
      CREATE INDEX IF NOT EXISTS idx_samples_status ON samples(status);
      CREATE INDEX IF NOT EXISTS idx_samples_customer ON samples(customer_id);
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }
  if (!hasColumn(db, 'customers', 'pipeline_stage')) {
    db.exec(`ALTER TABLE customers ADD COLUMN pipeline_stage TEXT CHECK (pipeline_stage IN ('prospect','sampling','spec_approved','customer'))`);
    // Backfill from what the books already know: accounts with real orders
    // are customers; sampled accounts are in sampling; the rest stay unknown.
    db.exec(`UPDATE customers SET pipeline_stage = 'customer'
             WHERE id IN (SELECT DISTINCT customer_id FROM orders WHERE status IN ('confirmed','fulfilled'))`);
    db.exec(`UPDATE customers SET pipeline_stage = 'sampling'
             WHERE pipeline_stage IS NULL AND id IN (SELECT DISTINCT customer_id FROM samples)`);
  }
}

function ensureSchema(db) {
  db.exec(SCHEMA);
  migrate(db);
}

module.exports = { ensureSchema, SCHEMA };
