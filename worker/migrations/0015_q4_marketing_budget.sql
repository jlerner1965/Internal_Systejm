-- Migration 0015 (James, 8 Oct 2026: "I don't see the budget anywhere"; the
-- $3,000 version, approved): the Q4 2026 marketing budget on Expenses & Budgets.
--
-- 1. The budget line by line (budget_plans, budget_plan_lines; new tables, also
--    in SCHEMA), from the package's budget.json (aragocor-marketing-2026-q4):
--    18 lines, $3,000; Oct 1,098, Nov 1,054, Dec 554; reserve 294.
-- 2. Marketing's monthly budget at CA-STK-01: $1,000, the $3,000 over three
--    months, written down in budget_changes as an import. Only where Marketing
--    has none: one set by hand meanwhile is left as it is.
-- 3. "Proposed; not yet approved" becomes "Proposed, then approved by James
--    Lerner on 8 Oct 2026" on the Google Search pilot (0013), the plan and deck
--    links (0014) and the package's three files on Assets (vault-imports.js),
--    only where they still read as written.
--
-- Add-only, and safe to run again.
CREATE TABLE IF NOT EXISTS budget_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  first_month TEXT NOT NULL,
  last_month TEXT NOT NULL,
  ceiling REAL,
  total REAL NOT NULL,
  reserve REAL NOT NULL DEFAULT 0,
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

INSERT INTO budget_plans (plan_key, title, category, first_month, last_month, ceiling, total, reserve, approval, notes)
VALUES ('aragocor-marketing-2026-q4', 'Q4 2026 marketing budget', 'Marketing', '2026-10', '2026-12', 3000, 3000, 294,
  'Approved by James Lerner on 8 Oct 2026',
  'A cap, not a spending target: unspent money stays unspent. Google Search is held to $300 a month from Oct 15 ($150 in October); November''s and December''s ad money is released only at the Nov 2 and Dec 1 reviews. The LinkedIn film boost ($150) is spent in November, if the Nov 2 review agrees. The reserve ($294) has no monthly split: record each draw as Marketing spend, with the date, the amount and why in its purpose. Taxes are excluded, and shared subscriptions are counted once. Estimates until invoices or quotes arrive: photography, the film edit, design templates, printed inserts, sample kits (about $25 each), business email and the AI and cloud allowance. The domain renewals count only those that renew Oct–Dec, so the October month shown is a placeholder. Prepared by James Lerner on 8 Oct 2026; the workbook is on Assets → Files, shelf Marketing.')
ON CONFLICT (plan_key) DO NOTHING;

INSERT INTO budget_plan_lines (plan_id, line_key, position, line_group, item, vendor, used_for, cost_type, billing, units, unit_price, months_json, total, basis, source_url, notes)
SELECT p.id, v.column1, v.column2, v.column3, v.column4, v.column5, v.column6, v.column7, v.column8, v.column9, v.column10, v.column11, v.column12, v.column13, v.column14, v.column15
  FROM budget_plans p, (VALUES
    ('google-search-ads', 1, 'Promote', 'Google Search ads', 'Google Ads', 'Search ads to bulk buyers', 'monthly', 'monthly cap', 1, 300, '{"2026-10":150,"2026-11":300,"2026-12":300}', 750, 'Plan allocation: $300 a month cap', NULL, 'Ads start Oct 15, so October is half a month. November and December money is released only at the Nov 2 and Dec 1 reviews. Unspent money stays unspent.'),
    ('linkedin-film-boost', 2, 'Promote', 'LinkedIn film boost', 'LinkedIn', 'Boost the 60-second film to blender audiences', 'one-time', 'one-time', NULL, NULL, '{"2026-10":0,"2026-11":150,"2026-12":0}', 150, 'Plan estimate; replace with the actual quote or invoice', NULL, 'November, after the film comes out Nov 9, and only if the Nov 2 review agrees.'),
    ('product-photography', 3, 'Make assets', 'Product photography', 'Photographer (to book)', 'Grades, grains, bags, super sacks, sample kit', 'one-time', 'one-time', NULL, NULL, '{"2026-10":400,"2026-11":0,"2026-12":0}', 400, 'Plan estimate; replace with the actual quote or invoice', NULL, 'Half-day session in October.'),
    ('film-edit', 4, 'Make assets', '60-second film edit', 'Freelance editor (to book)', '60-second film and three short cuts', 'one-time', 'one-time', NULL, NULL, '{"2026-10":0,"2026-11":350,"2026-12":0}', 350, 'Plan estimate; replace with the actual quote or invoice', NULL, 'Paid on delivery in November.'),
    ('design-templates', 5, 'Make assets', 'Design templates', 'Designer or Canva', 'Grade sheets, one-pager, LinkedIn templates', 'one-time', 'one-time', NULL, NULL, '{"2026-10":150,"2026-11":0,"2026-12":0}', 150, 'Plan estimate; replace with the actual quote or invoice', NULL, 'If templates are made in Canva, Canva Pro ($144 a year) comes out of this line.'),
    ('printed-inserts', 6, 'Make assets', 'Printed inserts and grade cards', 'Printer', 'Inserts for sample kits and shipments', 'one-time', 'one-time', NULL, NULL, '{"2026-10":75,"2026-11":0,"2026-12":0}', 75, 'Plan estimate; replace with the actual quote or invoice', NULL, NULL),
    ('sample-kits', 7, 'Samples', 'Sample kits and shipping', 'Carrier and packing', 'Sample kits for qualified buyers', 'monthly', 'as used', 4, 25, '{"2026-10":100,"2026-11":100,"2026-12":100}', 300, 'Estimate: up to 4 kits a month at about $25', NULL, 'Q4 target is 8 kits. International kits need a separate quote.'),
    ('vercel-pro', 8, 'Tools and subscriptions', 'Vercel Pro', 'Vercel', 'Hosting for aragocorminerals.com', 'monthly', 'monthly', 1, 20, '{"2026-10":20,"2026-11":20,"2026-12":20}', 60, 'Vendor list price, checked Oct 8, 2026', 'https://vercel.com/pricing', 'One developer seat. Metered extras come from the reserve.'),
    ('claude-team', 9, 'Tools and subscriptions', 'Claude Team standard', 'Anthropic', 'Claude for two users', 'monthly', 'monthly', 2, 25, '{"2026-10":50,"2026-11":50,"2026-12":50}', 150, 'Vendor list price, checked Oct 8, 2026', 'https://claude.com/pricing', 'Two standard seats at $25, billed monthly ($20 a seat if billed annually).'),
    ('plausible-business', 10, 'Tools and subscriptions', 'Plausible Business', 'Plausible', 'Website analytics', 'monthly', 'monthly', 1, 19, '{"2026-10":19,"2026-11":19,"2026-12":19}', 57, 'Vendor list price, checked Oct 8, 2026', 'https://plausible.io/#pricing', '10k monthly pageview tier.'),
    ('supabase-pro', 11, 'Tools and subscriptions', 'Supabase Pro', 'Supabase', 'Storage for quote requests', 'monthly', 'monthly', 1, 25, '{"2026-10":25,"2026-11":25,"2026-12":25}', 75, 'Vendor list price, checked Oct 8, 2026', 'https://supabase.com/pricing', 'One project.'),
    ('resend', 12, 'Tools and subscriptions', 'Resend transactional', 'Resend', 'Form notifications and the Nov and Dec newsletters', 'monthly', 'monthly', 1, 0, '{"2026-10":0,"2026-11":0,"2026-12":0}', 0, 'Vendor list price, checked Oct 8, 2026', 'https://resend.com/pricing', 'Free plan: 3,000 emails a month, 100 a day.'),
    ('business-email', 13, 'Tools and subscriptions', 'Business email', 'Current email provider', 'One mailbox', 'monthly', 'monthly', 1, 10, '{"2026-10":10,"2026-11":10,"2026-12":10}', 30, 'Estimate; replace with the actual invoice', NULL, 'Add $10 a month for each extra mailbox.'),
    ('cloudflare', 14, 'Tools and subscriptions', 'Cloudflare plan', 'Cloudflare', 'Internal system', 'monthly', 'monthly', 1, 5, '{"2026-10":5,"2026-11":5,"2026-12":5}', 15, 'Owner-stated price; active since Sep 2026', NULL, NULL),
    ('ai-cloud-usage', 15, 'Tools and subscriptions', 'AI and Google Cloud usage', 'Google Cloud and model APIs', 'Lead radar and inquiry research', 'monthly', 'metered', 1, 25, '{"2026-10":25,"2026-11":25,"2026-12":25}', 75, 'Allowance; usage not yet measured', NULL, 'Set a billing alert at $25 a month.'),
    ('domain-core', 16, 'Tools and subscriptions', 'Core domain renewal', 'Registrar (not verified)', 'aragocorminerals.com', 'one-time', 'annual', NULL, NULL, '{"2026-10":24,"2026-11":0,"2026-12":0}', 24, 'Estimate; registrar not verified', NULL, 'Only if it renews Oct-Dec; month shown is a placeholder.'),
    ('domain-others', 17, 'Tools and subscriptions', 'Other domain renewals', 'Registrar (not verified)', 'aragonitesoil.com, aragonitewater.com, aragonitesand.com', 'one-time', 'annual', NULL, NULL, '{"2026-10":45,"2026-11":0,"2026-12":0}', 45, 'Estimate: about $15 each; registrar not verified', NULL, 'Only those that renew Oct-Dec; month shown is a placeholder.'),
    ('reserve', 18, 'Reserve', 'Reserve', NULL, 'Direct mail (about $75), a Microsoft Ads test (up to $150) if the Nov 2 review agrees, extra samples or surprises', 'reserve', 'by decision', NULL, NULL, NULL, 294, 'Plan allocation', NULL, 'Not scheduled by month. Record each draw with the date, amount and reason.')
  ) AS v
 WHERE p.plan_key = 'aragocor-marketing-2026-q4'
ON CONFLICT (plan_id, line_key) DO NOTHING;

-- Written down first, while Marketing still has no budget to decide by.
INSERT INTO budget_changes (site_code, category, amount, source, changed_by)
SELECT 'CA-STK-01', 'Marketing', 1000, 'import', NULL
 WHERE EXISTS (SELECT 1 FROM mine_sites WHERE code = 'CA-STK-01')
   AND NOT EXISTS (SELECT 1 FROM fixed_budgets WHERE site_code = 'CA-STK-01' AND category = 'Marketing');
INSERT INTO fixed_budgets (site_code, category, amount, updated_by, updated_at)
SELECT 'CA-STK-01', 'Marketing', 1000, NULL, datetime('now')
 WHERE EXISTS (SELECT 1 FROM mine_sites WHERE code = 'CA-STK-01')
ON CONFLICT (site_code, category) DO NOTHING;

UPDATE ad_campaigns SET notes = replace(notes, 'Proposed; not yet approved.', 'Proposed, then approved by James Lerner on 8 Oct 2026.')
 WHERE name = 'Google Search pilot' AND instr(notes, '(aragocor-marketing-2026-q4, line google-search-ads): Proposed; not yet approved.') > 0;
UPDATE asset_links SET notes = 'The plan behind the Q4 2026 marketing budget. Proposed, then approved by James Lerner on 8 Oct 2026. James''s page on claude.ai: if it does not open, ask him to share it. The budget workbook, the targets and the milestones are on Assets → Files, shelf Marketing; the Google Search pilot is on Marketing → Google Ads.' WHERE url = 'https://claude.ai/code/artifact/5569e96f-0890-4616-b57b-5bb7f8ed4402' AND notes = 'The plan behind the Q4 2026 marketing budget. Proposed; not yet approved. James''s page on claude.ai: if it does not open, ask him to share it. The budget workbook, the targets and the milestones are on Assets → Files, shelf Marketing; the Google Search pilot is on Marketing → Google Ads.';
UPDATE asset_links SET notes = 'The slides for the Q4 2026 marketing budget. Proposed, then approved by James Lerner on 8 Oct 2026. James''s deck on claude.ai: if it does not open, ask him to share it.' WHERE url = 'https://claude.ai/artifact/Rggb968GE6RTT1CSB1PAnU' AND notes = 'The slides for the Q4 2026 marketing budget. Proposed; not yet approved. James''s deck on claude.ai: if it does not open, ask him to share it.';
UPDATE asset_files SET notes = replace(replace(notes, 'Proposed; not yet approved.', 'Proposed, then approved by James Lerner on 8 Oct 2026.'), 'Its Google Search line is the planned campaign "Google Search pilot" on Marketing → Google Ads; nothing else in it is loaded anywhere, and the Marketing budget on Expenses & Budgets is unchanged.', 'It is on Expenses & Budgets: every line by month as the Q4 2026 marketing budget, and Marketing at $1,000 a month (the $3,000 over three months). Its Google Search line is also the campaign "Google Search pilot" on Marketing → Google Ads.')
 WHERE tags = 'Q4 2026, marketing budget, aragocor-marketing-2026-q4' AND instr(notes, 'Proposed; not yet approved.') > 0;
