-- Migration 0014 (James, 8 Oct 2026, the Q4 2026 marketing package again:
-- "upload into the relevant areas"): the package's two references, the plan
-- and the deck behind the Q4 2026 marketing budget, on Assets → Links under
-- Marketing, beside the package's workbook, targets and milestones on Assets →
-- Files (worker/src/vault-imports.js). Both are James's pages on claude.ai,
-- private until he shares them.
--
-- Add-only; safe to run again. A link is added only when no link to the same
-- address is there (case and a trailing slash aside), as in 0011.
INSERT INTO asset_links (title, url, category, owner, notes)
SELECT v.column1, v.column2, v.column3, v.column4, v.column5
  FROM (VALUES
    ('Q4 2026 marketing plan', 'https://claude.ai/code/artifact/5569e96f-0890-4616-b57b-5bb7f8ed4402', 'Marketing', 'James',
     'The plan behind the Q4 2026 marketing budget (proposed; not yet approved). James''s page on claude.ai: if it does not open, ask him to share it. The budget workbook, the targets and the milestones are on Assets → Files, shelf Marketing; the Google Search pilot is on Marketing → Google Ads.'),
    ('Q4 2026 marketing deck', 'https://claude.ai/artifact/Rggb968GE6RTT1CSB1PAnU', 'Marketing', 'James',
     'The slides for the Q4 2026 marketing budget (proposed; not yet approved). James''s deck on claude.ai: if it does not open, ask him to share it.')
  ) AS v
 WHERE NOT EXISTS (SELECT 1 FROM asset_links l WHERE lower(rtrim(l.url, '/')) = lower(rtrim(v.column2, '/')));
