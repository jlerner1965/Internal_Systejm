-- Migration 0008 (James, 30 Sep 2026: "the budget is fixed, no variations"):
-- a budget is one amount per site and category, the same every month until a
-- manager changes it. The tables are made here as well as in the schema,
-- because migrations run before the schema step.
--
-- Each site and category starts from the figure it has now: its latest month
-- up to this one, or else its earliest month ahead. If that month says "Needs
-- a number", the category starts with no budget (an older figure is not
-- brought back). "This month" is California's: UTC less eight hours is never
-- ahead of it. The monthly rows in budgets are left as they are, unread from
-- now on. Every fixed amount starts its history here. Safe to run again: an
-- amount already set, or a history already begun, is left alone.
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

INSERT INTO fixed_budgets (site_code, category, amount)
SELECT site_code, category, amount FROM (
  SELECT site_code, category, amount, source_status,
         ROW_NUMBER() OVER (
           PARTITION BY site_code, category
           ORDER BY CASE WHEN month <= strftime('%Y-%m', 'now', '-8 hours') THEN 0 ELSE 1 END,
                    CASE WHEN month <= strftime('%Y-%m', 'now', '-8 hours') THEN month END DESC,
                    month
         ) AS n
    FROM budgets
) WHERE n = 1 AND source_status != 'needs_number' AND amount >= 0
ON CONFLICT (site_code, category) DO NOTHING;

INSERT INTO budget_changes (site_code, category, amount, source)
SELECT f.site_code, f.category, f.amount, 'monthly budgets' FROM fixed_budgets f
 WHERE NOT EXISTS (SELECT 1 FROM budget_changes c WHERE c.site_code = f.site_code AND c.category = f.category);
