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
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  customer_po TEXT,
  quote_document_id INTEGER -- the quote it was raised from (WP-3); no FK: invoices restore before documents
);
-- One quote, one live invoice (WP-4b): a second invoice for the same quote is
-- refused by the database itself, not just by the code that checks first.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_per_quote ON invoices(quote_document_id)
  WHERE quote_document_id IS NOT NULL AND status != 'void';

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

-- The budget as it is now (James, 30 Sep 2026: "fixed, no variations"): one
-- amount per site and category, the same every month until a manager changes
-- it (worker migration 0008 started each from its latest monthly figure; the
-- monthly rows above are kept, no longer read). Every change is kept in
-- budget_changes, with who and where it came from; an amount of NULL there is
-- a budget taken off.
CREATE TABLE IF NOT EXISTS fixed_budgets (
  site_code TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount >= 0),
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (site_code, category)
);
CREATE TABLE IF NOT EXISTS budget_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL,
  source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','import','monthly budgets')),
  changed_by INTEGER REFERENCES users(id),
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_budget_changes ON budget_changes(site_code, category, id);

-- A budget set out line by line over a run of months (James, 8 Oct 2026: the
-- Q4 2026 marketing budget, approved), beside the one fixed amount a month
-- each category has above. It comes as a package and is loaded by a
-- migration; Expenses & Budgets shows it with the category's logged spend
-- for each of its months. Spend is still logged as expenses, never against a
-- line. A line's months are JSON ({"2026-10": 150, ...}); a reserve has none,
-- only its total, as it is drawn on by decision.
CREATE TABLE IF NOT EXISTS budget_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  -- The expense category its spend is logged under, across every site.
  category TEXT NOT NULL,
  first_month TEXT NOT NULL,
  last_month TEXT NOT NULL,
  ceiling REAL,
  total REAL NOT NULL,
  reserve REAL NOT NULL DEFAULT 0,
  -- As said: "Approved by James Lerner, 8 Oct 2026".
  approval TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS budget_plan_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES budget_plans(id),
  line_key TEXT NOT NULL,
  position INTEGER NOT NULL,
  line_group TEXT NOT NULL,
  item TEXT NOT NULL,
  vendor TEXT,
  used_for TEXT,
  cost_type TEXT NOT NULL,
  billing TEXT,
  units REAL,
  unit_price REAL,
  months_json TEXT,
  total REAL NOT NULL,
  basis TEXT,
  source_url TEXT,
  notes TEXT,
  UNIQUE (plan_id, line_key)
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
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- The evaluation (30 Sep 2026): when the sample reached the customer, and
  -- by when their feedback is expected (worker migration 0009 added these).
  delivered_at TEXT,
  feedback_due_at TEXT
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

-- ---- Documents module: brand layer, register & vault ------------------------
-- One place where any AragoCor document is generated, numbered, stored and
-- retrieved (docs/document-system-spec.md). Three rules are structural here:
--   * numbers are allocated at ISSUE, never at draft, so abandoned drafts
--     don't burn sequence numbers and leave gaps an auditor has to ask about;
--   * documents are voided, never deleted — the register is the audit trail;
--   * every document pins the brand_version it was generated under, so
--     reissuing a March 2027 invoice reproduces March 2027's letterhead.

-- Versioned brand record. Editing the brand writes a NEW row and flips
-- is_active; it is never an UPDATE in place, because documents point at the
-- version they were generated under. Page geometry and the logo size cap stay
-- in client/src/brand/brand.config.ts — they are code decisions, not brand-
-- screen fields — and the loader merges this row over those defaults.
CREATE TABLE IF NOT EXISTS brand_config (
  version INTEGER PRIMARY KEY,
  effective_from TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0,
  logo_full_url TEXT,
  logo_knockout_url TEXT,
  logo_mark_url TEXT,
  colors_json TEXT NOT NULL,
  type_json TEXT NOT NULL,
  company_json TEXT NOT NULL,
  legal_footer_text TEXT NOT NULL,
  legal_footer_internal TEXT,
  payment_json TEXT,
  sales_unit TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_brand_config_active
  ON brand_config(is_active) WHERE is_active = 1;

-- Per type, per year sequence. Rows are claimed with a conditional UPDATE
-- (see allocateDocNumber in services.js) because neither node:sqlite's helper
-- API nor D1 gives us SELECT ... FOR UPDATE.
CREATE TABLE IF NOT EXISTS doc_sequences (
  doc_type TEXT NOT NULL,
  year INTEGER NOT NULL,
  next_seq INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (doc_type, year)
);

-- The register. 'uploaded' covers non-generated files (lab COAs, the OMRI
-- listing, signed contracts) so there is one place to look for any AragoCor
-- document; those carry no doc_number.
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_type TEXT NOT NULL CHECK (doc_type IN
    ('invoice','quote','purchase_order','sample_dispatch','tds','presentation','letter','uploaded')),
  doc_number TEXT UNIQUE,
  title TEXT NOT NULL,
  linked_type TEXT CHECK (linked_type IN ('sale','invoice','sample','customer','site','expense')),
  linked_id INTEGER,
  site_code TEXT,
  -- The figure the document commits to, where it has one (an invoice total, a
  -- quote total, a PO value). It drives the approval tier through the same
  -- §4 matrix the expense module uses; NULL for documents that commit to no
  -- money, such as a letter or an uploaded file.
  amount REAL,
  -- The document's own structured content, where it has no other home.
  --
  -- An invoice document needs none of this: its figures live in the invoices table and
  -- are read back from there. A quote has no such record — it commits to
  -- nothing, moves no stock and takes no payment — and the spec files quotes
  -- under Documents rather than Sales, so its lines are kept here. That is what
  -- makes "convert to invoice" possible: the line items are read from this,
  -- not scraped back out of a PDF.
  payload_json TEXT,
  -- Where this document came from, when it came from another one — a quote
  -- that was converted into an invoice links the two register rows.
  source_document_id INTEGER REFERENCES documents(id),
  brand_version INTEGER NOT NULL REFERENCES brand_config(version),
  template_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','pending_approval','issued','void')),
  file_key TEXT,
  file_format TEXT,
  file_size INTEGER,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  issued_at TEXT,
  voided_at TEXT,
  voided_by INTEGER REFERENCES users(id),
  void_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_documents_type_status ON documents(doc_type, status);
CREATE INDEX IF NOT EXISTS idx_documents_linked ON documents(linked_type, linked_id);
CREATE INDEX IF NOT EXISTS idx_documents_created ON documents(created_at);

-- A reissue keeps the original number and adds a revision row.
CREATE TABLE IF NOT EXISTS document_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  revision_no INTEGER NOT NULL,
  file_key TEXT NOT NULL,
  note TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (document_id, revision_no)
);
CREATE INDEX IF NOT EXISTS idx_document_revisions ON document_revisions(document_id);

-- Approval votes on a document. The TIER comes from the expense approval
-- matrix (approvalRequirement in services.js) — the same §4 thresholds, not a
-- parallel set — and so do the rules around it: no self-approval, one vote per
-- approver, a rejection must carry an explanation.
CREATE TABLE IF NOT EXISTS document_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  approver_id INTEGER NOT NULL REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
  comment TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (document_id, approver_id)
);
CREATE INDEX IF NOT EXISTS idx_document_approvals ON document_approvals(document_id);

-- The vault index. Bytes live in object storage — R2 on Cloudflare, the data
-- volume on the Express deployment — and this table is the record of what is
-- there. Nothing binary is stored in D1: presentations and scanned contracts
-- would not fit the row limits, and a database is the wrong place for them.
--
-- Every version of a document's file gets a row. documents.file_key points at
-- the current one; the rest are the history, which is what makes the vault
-- versioned rather than merely overwritable.
CREATE TABLE IF NOT EXISTS document_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  -- The object key. Unique across the bucket, and never reused: a superseded
  -- version keeps its own object so an old link stays honest.
  r2_key TEXT NOT NULL UNIQUE,
  -- What the file was called when it arrived, which is not what it is called
  -- in the bucket.
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  note TEXT,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (document_id, version)
);
CREATE INDEX IF NOT EXISTS idx_document_files_doc ON document_files(document_id, version);

-- ---- Asset locker: what the company holds outside this system --------------
-- Two registers people otherwise keep in their heads or dig out of old chats:
-- every domain AragoCor owns, and links to where things live — the RFP
-- tracker, the audit history, the shared drive. A row records where an asset
-- is and who looks after it. It never holds a password: a login belongs in a
-- password manager, and the locker says whose it is.

-- A lapsed domain takes the website and any mailbox on it down with it, and
-- anyone can register it the day it drops. The expiry date is what the renewal
-- warning reads (routes/locker.js), so NULL means "nobody has checked yet".
CREATE TABLE IF NOT EXISTS domains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Stored normalized — lower case, no scheme, path or leading www. — so the
  -- same domain pasted two ways is caught by UNIQUE rather than listed twice.
  domain TEXT NOT NULL UNIQUE,
  registrar TEXT,
  expires_on TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 0 CHECK (auto_renew IN (0, 1)),
  dns_host TEXT,
  purpose TEXT,
  -- Who holds the registrar login: a person, never the credential.
  managed_by TEXT,
  notes TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The link library. Categories are free text: unlike expense categories they
-- carry no rules, so the list can grow without a table rebuild on D1.
CREATE TABLE IF NOT EXISTS asset_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  -- http(s) only, checked on write: every row is rendered as a clickable link.
  url TEXT NOT NULL,
  category TEXT NOT NULL,
  -- Who keeps the thing behind the link current.
  owner TEXT,
  notes TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---- Marketing: the website and paid search --------------------------------
-- The figures are copied in each month from Google Analytics and Google Ads
-- rather than pulled from their APIs: the Ads API needs a developer token that
-- Google has to approve, and a month's numbers take a minute to type. The
-- exported report itself is filed in the document vault, so the original can
-- be opened again later.

-- One row per month from Google Analytics (GA4). Counts are as GA reports
-- them and may be left empty; engagement_rate is a percentage, 0–100.
CREATE TABLE IF NOT EXISTS web_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month TEXT NOT NULL UNIQUE,
  users INTEGER,
  sessions INTEGER,
  views INTEGER,
  engagement_rate REAL,
  -- GA4's "key events" (called conversions until 2024): enquiries, quote
  -- requests — whatever the site is set up to count.
  key_events INTEGER,
  top_sources TEXT,
  notes TEXT,
  report_url TEXT,
  document_id INTEGER REFERENCES documents(id),
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A Google Ads campaign as the company sees it: what it is for, where it sends
-- people, and the monthly budget approved for it. The money itself is approved
-- in Expenses like any other Marketing spend; this is the plan it is held to.
CREATE TABLE IF NOT EXISTS ad_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Unique whatever the capitals: "brand search" is the same campaign as
  -- "Brand search", and two rows would split its history between them.
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','active','paused','ended')),
  goal TEXT,
  landing_page TEXT,
  monthly_budget REAL,
  start_date TEXT,
  owner TEXT,
  notes TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A campaign's month, copied from Google Ads. conversions is REAL because
-- Google credits fractions of a conversion under data-driven attribution.
CREATE TABLE IF NOT EXISTS ad_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES ad_campaigns(id),
  month TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  conversions REAL NOT NULL DEFAULT 0,
  notes TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (campaign_id, month)
);

-- Failed sign-ins, for the login back-off (routes/auth-routes.js). Kept in the
-- database because on Cloudflare every Worker instance has its own memory, so
-- a count kept there did not hold. key = client IP | username as looked up.
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  first_at INTEGER NOT NULL
);
-- The hourly prune scans by age (WP-6); without this every failed sign-in
-- read the whole table.
CREATE INDEX IF NOT EXISTS login_attempts_first_at ON login_attempts(first_at);
-- Sign-in links (worker/src/sign-in-links.js): a forgotten password's way
-- back in, by email. The link's code is never kept, only its SHA-256, so a
-- copy of the database cannot sign anyone in. One use, 15 minutes; times are
-- milliseconds, as in login_attempts. Not in the backup.
CREATE TABLE IF NOT EXISTS login_links (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS login_links_user ON login_links(user_id, used_at);
CREATE INDEX IF NOT EXISTS login_links_expires ON login_links(expires_at);

-- ---- Notifications (notify.js) ----------------------------------------------
-- Nothing in the system waits for a vote: when something happens that a team
-- member asked to hear about, they get an email. Who hears about what is
-- Settings → Notify; events is a JSON list of event keys (notify.js EVENTS).
CREATE TABLE IF NOT EXISTS notify_recipients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  events TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every notification the system raised, whether or not it went out as mail:
-- 'sent' through the mail service, 'logged' when no service is configured (so
-- the log shows what would have been sent), 'failed' with the error, 'nobody'
-- when no recipient had the event ticked. ref_type/ref_id name the record it
-- was about; the sweep (notify.js) uses them so a thing is raised once.
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  to_emails TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('sent','logged','failed','nobody')),
  error TEXT,
  ref_type TEXT,
  ref_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_ref ON notifications(event, ref_type, ref_id);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);

-- ---- Leads (leads.js) ---------------------------------------------------------
-- A lead is a company on the customers table at its first stage, with what
-- makes it qualified: where it came from, what it asked for, who owns it and
-- what happens next. Kept beside customers rather than in it so the live
-- table needs no rebuild: one row per company, made when a lead arrives or
-- someone fills these in. closed_reason set = "not a fit", whatever the stage.
CREATE TABLE IF NOT EXISTS lead_details (
  customer_id INTEGER PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  source TEXT CHECK (source IN ('website','sample_request','trade_show','referral','outreach','ads','other')),
  segment TEXT,
  owner_id INTEGER REFERENCES users(id),
  ask TEXT,
  website TEXT,
  next_step TEXT,
  next_step_at TEXT,
  closed_reason TEXT,
  closed_at TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- What happened with a company: calls, emails, meetings, notes, a website
-- form that came in, and the system's own moves (a sample requested, a quote
-- sent). One timeline per company, newest first.
CREATE TABLE IF NOT EXISTS customer_activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('call','email','meeting','note','form','system')),
  summary TEXT NOT NULL,
  happened_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_customer_activities ON customer_activities(customer_id, happened_at);
-- Website enquiries by when they came in (worker reminders.js, the Marketing results).
CREATE INDEX IF NOT EXISTS idx_customer_activities_kind ON customer_activities(kind, created_at);

-- Where a lead came from, as the website saw it: the first visit's campaign
-- tags, landing page and referrer, and the latest Google Ads click (gclid, or
-- gbraid / wbraid from iOS) with when it happened — what lets won business be
-- reported back to Google Ads. First touch is kept; a newer ad click replaces
-- the old one, since a conversion counts against a click still inside
-- Google's window. One row per company.
CREATE TABLE IF NOT EXISTS lead_attribution (
  customer_id INTEGER PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_term TEXT,
  utm_content TEXT,
  gclid TEXT,
  gbraid TEXT,
  wbraid TEXT,
  click_at TEXT,
  landing_page TEXT,
  referrer TEXT,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- What the customer said to a quote. A quote is a document (the register row
-- holds its lines); its answer lives here so the register needs no new
-- column. Accepted, declined with the reason, or expired; converting a quote
-- to an invoice records accepted by itself. One row per quote.
CREATE TABLE IF NOT EXISTS quote_outcomes (
  document_id INTEGER PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL CHECK (outcome IN ('accepted','declined','expired')),
  reason TEXT,
  decided_at TEXT NOT NULL,
  decided_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---- Google Analytics, pulled (ga4.js) --------------------------------------
-- The monthly figures land in web_reports (above) by themselves once a Google
-- service account is connected; these hold the finer grain the sync also
-- brings: the last 90 days by day, and each month's top pages.
CREATE TABLE IF NOT EXISTS web_daily (
  date TEXT PRIMARY KEY,
  users INTEGER,
  sessions INTEGER,
  views INTEGER,
  key_events INTEGER,
  synced_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS web_pages (
  month TEXT NOT NULL,
  path TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  key_events INTEGER NOT NULL DEFAULT 0,
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (month, path)
);
-- Every sync run, so the page can say when the figures were last pulled and
-- what went wrong when they were not.
CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  ran_at TEXT NOT NULL DEFAULT (datetime('now')),
  ok INTEGER NOT NULL,
  message TEXT
);

-- ---- Knowing when something breaks (WP-7, problems.js) -------------------------
-- Each unexpected server error: what was asked for and what went wrong, never
-- the request's body. The newest 1,000 are kept (the nightly housekeeping).
CREATE TABLE IF NOT EXISTS error_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  method TEXT,
  path TEXT,
  status INTEGER,
  message TEXT
);
-- Each run of each hourly job (morning.js): one failing never stops the next,
-- and Setup reads here whether every nightly job ran.
CREATE TABLE IF NOT EXISTS job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ok INTEGER NOT NULL DEFAULT 0,
  message TEXT
);
CREATE INDEX IF NOT EXISTS job_runs_finished_at ON job_runs(finished_at);
-- Each job's latest run (Setup, the heartbeat, the missed-run check), and the
-- failures alone (the hourly problems check).
CREATE INDEX IF NOT EXISTS job_runs_job_finished ON job_runs(job, finished_at);
CREATE INDEX IF NOT EXISTS job_runs_failed ON job_runs(finished_at) WHERE ok = 0;

-- ---- Google Ads, connected (ads.js) ------------------------------------------
-- A script in the Google Ads account (Marketing → Google Ads shows it) sends
-- each campaign's days, the search terms, and which campaign each lead's ad
-- click came from; it takes back the leads that became business and uploads
-- them to Google Ads as offline conversions.

-- Each campaign's day, as Google Ads reports it. Months roll up into
-- ad_results, so the Ads page fills itself in.
CREATE TABLE IF NOT EXISTS ads_daily (
  date TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  campaign_name TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  conversions REAL NOT NULL DEFAULT 0,
  conversion_value REAL NOT NULL DEFAULT 0,
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, campaign_id)
);

-- What people searched before clicking, the last 30 days — replaced each sync.
CREATE TABLE IF NOT EXISTS ads_search_terms (
  term TEXT NOT NULL,
  campaign_name TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  conversions REAL NOT NULL DEFAULT 0,
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (term, campaign_name)
);

-- The campaign, ad group and keyword behind the ad clicks that became leads
-- (lead_attribution.gclid): a lead's campaign is known even when the ad
-- carries no campaign tags.
CREATE TABLE IF NOT EXISTS ads_clicks (
  gclid TEXT PRIMARY KEY,
  click_date TEXT,
  campaign_id TEXT,
  campaign_name TEXT,
  ad_group TEXT,
  keyword TEXT,
  match_type TEXT,
  synced_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Business reported back to Google Ads by click id — a lead that qualified
-- (a sample requested, or marked by hand), a sample shipped, a quote
-- accepted, a customer's invoice paid — each once per company. Google then
-- bids for the clicks that become customers, not just the ones that fill a form.
CREATE TABLE IF NOT EXISTS ads_conversions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  milestone TEXT NOT NULL CHECK (milestone IN ('qualified','sample_shipped','quote_accepted','customer_paid')),
  gclid TEXT,
  gbraid TEXT,
  wbraid TEXT,
  click_at TEXT,
  converted_at TEXT NOT NULL,
  value REAL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','skipped')),
  note TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (customer_id, milestone)
);

-- Documents sent to customers from the system (documents.js emailDocument):
-- what went to whom, with which version of the file, and whether the mail
-- service took it. A sent one is also a line on the company's timeline.
CREATE TABLE IF NOT EXISTS document_emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  to_emails TEXT NOT NULL,
  cc_emails TEXT,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  file_version INTEGER,
  status TEXT NOT NULL CHECK (status IN ('sent','failed')),
  error TEXT,
  sent_by INTEGER REFERENCES users(id),
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_document_emails_doc ON document_emails(document_id, id);

-- Each reminder that went out (worker reminders.js; migration 0010 marked the
-- enquiries from before it went live), so none goes twice: an
-- unanswered website enquiry (kind 'enquiry', the form's timeline line, stage
-- 'owner' then 'managers') and late sample feedback (kind 'sample_feedback',
-- the sample, stage the date it was expected).
CREATE TABLE IF NOT EXISTS reminders_sent (
  kind TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  stage TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, ref_id, stage)
);

-- When an owner was last told a lead of theirs is going cold (hub.js
-- goingCold): once a fortnight per company at most.
CREATE TABLE IF NOT EXISTS lead_nudges (
  customer_id INTEGER PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  nudged_at TEXT NOT NULL
);

-- ---- The team hub (hub.js) --------------------------------------------------
-- Each person's contact details, which the users table does not hold: where
-- their mentions, tasks and morning digest are mailed, and whether they want
-- them mailed at all.
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email TEXT,
  phone TEXT,
  title TEXT,
  email_mentions INTEGER NOT NULL DEFAULT 1,
  digest INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A conversation on a record — a sample, a quote or other document, an
-- invoice, a spend entry, a campaign, a task — or a post on the team board
-- (entity 'team', id 0) and the replies to it (entity 'post', the post's id).
-- A company's conversation is its timeline (customer_activities), not this.
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('sample','document','invoice','expense','campaign','task','team','post')),
  entity_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  author_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  edited_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_comments_entity ON comments(entity_type, entity_id, id);

-- Each person's inbox: an @mention, a task given to them or finished for
-- them, a reply in a conversation they are part of, a team post, activity on
-- a lead they own. The sidebar counts what is unread.
CREATE TABLE IF NOT EXISTS inbox_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('mention','task','reply','post','lead','event')),
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  entity_type TEXT,
  entity_id INTEGER,
  actor_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_inbox_user ON inbox_items(user_id, read_at, id);

-- Something to do, by a date, about something — given to a teammate or kept
-- for yourself. Done or not.
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  notes TEXT,
  assignee_id INTEGER REFERENCES users(id),
  due_on TEXT,
  entity_type TEXT CHECK (entity_type IN ('customer','sample','document','invoice','expense','campaign')),
  entity_id INTEGER,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  done_at TEXT,
  done_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, done_at, due_on);
CREATE INDEX IF NOT EXISTS idx_tasks_entity ON tasks(entity_type, entity_id);

-- Keys for the outside services — the Resend key that sends mail, the Google
-- service-account key that reads Analytics — when a manager sets them in the
-- app rather than on the server (keys.js). Written and read by the code that
-- uses them; never sent back to a browser and never in a backup.
CREATE TABLE IF NOT EXISTS connection_keys (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Assets: the files the team reaches for — logos, product photos, website
-- images, brochures, certificates — each one an 'uploaded' row in the
-- Documents vault, shelved here so it is found by shelf and name rather than by
-- scrolling the register. Removing one here leaves the file in Documents.
CREATE TABLE IF NOT EXISTS asset_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  shelf TEXT NOT NULL,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  -- Who keeps it current.
  owner TEXT,
  notes TEXT,
  -- Free words for search: "logo, dark, svg-export".
  tags TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The website's own files — technical data sheets, brochures, photos, videos —
-- as the nightly check finds them on aragocorminerals.com (worker/src/website.js).
-- Each is copied into R2 under website/, by its content's SHA-256, so a file
-- the website replaces keeps its earlier copy (site_file_versions); nothing
-- here is ever deleted. A file the website stops using is marked gone_at.
CREATE TABLE IF NOT EXISTS site_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,            -- /resources/tds-oa-001-….pdf
  kind TEXT NOT NULL CHECK (kind IN ('pdf','image','video')),
  title TEXT NOT NULL,
  alt TEXT,                             -- the website's own description of an image
  pages TEXT,                           -- JSON: the pages that use it
  content_type TEXT,
  bytes INTEGER,
  etag TEXT,
  last_modified TEXT,
  sha256 TEXT,                          -- of the copy held now
  r2_key TEXT,
  -- pending: to be copied (new, or changed on the website); copied; failed
  -- (tried again at the next check); too_large (over the copy limit).
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','copied','failed','too_large')),
  error TEXT,
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  copied_at TEXT,
  changed_at TEXT,                      -- when a new version was copied
  gone_at TEXT,                         -- when the website stopped using it
  was_gone_at TEXT                      -- the last time it had gone, kept once it is back
);
CREATE TABLE IF NOT EXISTS site_file_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL REFERENCES site_files(id),
  sha256 TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  content_type TEXT,
  copied_at TEXT NOT NULL DEFAULT (datetime('now')),  -- first copied
  last_copied_at TEXT,                  -- copied again, when the website went back to it
  UNIQUE (file_id, sha256)
);

-- Every record an admin deleted (worker/src/deletion.js): what it was, and a
-- copy of it and of everything that went with it or let go of it (lines,
-- payments, follow-ups, versions, discussion, links), as JSON, written in the
-- same batch as the deletion. Files that were held in the database are copied
-- to R2 under deleted/ first; the snapshot names where.
CREATE TABLE IF NOT EXISTS deleted_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('sample','order','shipment','invoice','document')),
  record_id INTEGER NOT NULL,
  label TEXT NOT NULL,                  -- SMP-…, ORD-…, INV-…, a document's number or title
  status TEXT,                          -- what it was when it went
  reason TEXT,
  snapshot TEXT NOT NULL,
  deleted_by INTEGER REFERENCES users(id),
  deleted_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_deleted_records_kind ON deleted_records(kind, record_id);

-- The website's history (Marketing → Website history, worker/src/site-audit.js).
-- Each page on the sitemap as the nightly check last read it, with what it is
-- missing (issues, a JSON list of codes) and its score out of 100.
CREATE TABLE IF NOT EXISTS site_pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,            -- /industries/glass
  status INTEGER,                       -- 200, or what it answered (0: no answer)
  title TEXT,
  description TEXT,
  h1 TEXT,
  words INTEGER,
  text_hash TEXT,                       -- SHA-256 of its visible text: a change is new content
  bytes INTEGER,
  ms INTEGER,
  score INTEGER,
  issues TEXT,
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  changed_at TEXT,                      -- when its text last changed
  gone_at TEXT                          -- when the sitemap stopped listing it
);
-- One row a check: the site's score, the things to fix, and by issue.
CREATE TABLE IF NOT EXISTS site_audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  checked_at TEXT NOT NULL DEFAULT (datetime('now')),
  pages INTEGER NOT NULL,
  files INTEGER,
  score INTEGER,
  issues INTEGER,
  detail TEXT                           -- JSON: pages affected, by issue code
);
-- The history itself: what the check saw change (source check), the website's
-- merged pull requests and audit reports (repo, audit: ref names each, so one
-- is never added twice), and notes people add of what they changed (note).
CREATE TABLE IF NOT EXISTS site_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,                     -- when it happened (UTC)
  source TEXT NOT NULL CHECK (source IN ('check','repo','audit','note')),
  kind TEXT NOT NULL,                   -- pr, report, note, baseline, title, content, fixed, issue, file_added, score…
  path TEXT,                            -- the page, where there is one
  title TEXT NOT NULL,
  detail TEXT,
  ref TEXT,                             -- pr:12, report:LAUNCH-AUDIT-2026-08-12
  url TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT,
  UNIQUE (source, ref)
);
CREATE INDEX IF NOT EXISTS idx_site_changes_at ON site_changes(at);

-- Small editable numbers the system reads at run time — the spend figure that
-- earns an email, for one. Key/value, edited on Settings → Notify.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

// ---- in-place upgrade of pre-Plan-module databases --------------------------
// Fresh databases get the full shape from SCHEMA above. Databases created
// before this update (a persistent Express deployment, or the live D1 — which
// runs the SQL equivalent of this in worker/patches/) are upgraded here.
// Every step is idempotent: it checks for the column before touching anything.

function tableExists(db, table) {
  return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table);
}

function hasColumn(db, table, column) {
  return !!db.prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`).get(table, column);
}

function migrate(db) {
  // Spend is logged, not queued (services.js createExpense): anything still
  // waiting for a vote from before is on the books.
  db.exec(`UPDATE expenses SET status = 'approved' WHERE status = 'pending'`);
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
    // CHECK in place. On D1 the same change ran through the deploy's data patch (run 19).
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

  // documents.amount arrived with the invoice-generation work, after the
  // register tables had already shipped. A database created between the two
  // has the table without the column.
  if (tableExists(db, 'documents') && !hasColumn(db, 'documents', 'amount')) {
    db.exec('ALTER TABLE documents ADD COLUMN amount REAL');
  }

  // Quotes arrived after the register shipped, and brought their own content
  // with them.
  if (tableExists(db, 'documents') && !hasColumn(db, 'documents', 'payload_json')) {
    db.exec('ALTER TABLE documents ADD COLUMN payload_json TEXT');
    db.exec('ALTER TABLE documents ADD COLUMN source_document_id INTEGER REFERENCES documents(id)');
  }

  // document_files began as a blob table in D1 and is now an index of objects
  // held outside it. A development database from before the move is rebuilt:
  // the bytes it holds are drafts, and the production database has never had
  // the table at all, so there is nothing to migrate out.
  if (tableExists(db, 'document_files') && hasColumn(db, 'document_files', 'data')) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('DROP TABLE document_files');
    db.exec(`
      CREATE TABLE document_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        r2_key TEXT NOT NULL UNIQUE,
        filename TEXT NOT NULL,
        content_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        note TEXT,
        uploaded_by INTEGER NOT NULL REFERENCES users(id),
        uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (document_id, version)
      )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_document_files_doc ON document_files(document_id, version)');
    db.exec('PRAGMA foreign_keys = ON');
  }
}

// ---- documents module: brand config seed + sequence priming -----------------
// Runs on every start, idempotently. Two jobs:
//
// 1. There must always be an active brand_config row, so a document generated
//    before anyone opens Settings -> Brand still pins a real version. Version 1
//    is seeded from brand-defaults.json, which is generated from
//    client/src/brand/brand.config.ts (scripts/make-defaults.js).
//    Later versions come from the Brand screen and are never touched here.
//
// 2. The register allocates invoice numbers as INV-YYYY-NNNN — the same shape
//    the Sales module has been minting into invoices.invoice_number since
//    before this module existed. Priming doc_sequences past the highest number
//    already issued keeps the two from ever handing out the same number,
//    whichever way the overlap is finally resolved.
function seedDocumentsModule(db) {
  const brandRows = db.prepare('SELECT COUNT(*) AS c FROM brand_config').get().c;
  if (brandRows === 0) {
    const d = require('./brand-defaults.json');
    db.prepare(
      `INSERT INTO brand_config
         (version, effective_from, is_active, logo_full_url, logo_knockout_url,
          logo_mark_url, colors_json, type_json, company_json,
          legal_footer_text, legal_footer_internal, updated_by, updated_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, NULL, datetime('now'))`
    ).run(
      d.version, d.effectiveFrom,
      d.logo.full, d.logo.knockout, d.logo.markOnly,
      JSON.stringify(d.colors), JSON.stringify(d.type), JSON.stringify(d.company),
      d.legalFooter, d.legalFooterInternal
    );
  }

  primeDocSequences(db);
}

// Separate from the brand seed because it has to run AFTER any demo/real seed
// too: ensureSchema runs before seed.js creates its invoices, so on a fresh
// database the first pass has nothing to prime from.
function primeDocSequences(db) {
  // Highest INV-YYYY-NNNN the Sales module has already used, per year.
  const used = db.prepare(
    `SELECT CAST(substr(invoice_number, 5, 4) AS INTEGER) AS year,
            MAX(CAST(substr(invoice_number, -4) AS INTEGER)) AS maxSeq
       FROM invoices
      WHERE invoice_number LIKE 'INV-____-____'
      GROUP BY year`
  ).all();
  for (const { year, maxSeq } of used) {
    if (!year || !maxSeq) continue;
    db.prepare(
      `INSERT INTO doc_sequences (doc_type, year, next_seq) VALUES ('invoice', ?, ?)
       ON CONFLICT (doc_type, year) DO UPDATE SET next_seq = MAX(next_seq, excluded.next_seq)`
    ).run(year, maxSeq + 1);
  }
}

function ensureSchema(db) {
  db.exec(SCHEMA);
  migrate(db);
  seedDocumentsModule(db);
}

module.exports = { ensureSchema, primeDocSequences, SCHEMA };
