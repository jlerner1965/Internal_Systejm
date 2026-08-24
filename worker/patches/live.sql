-- 2026-08-24: reconcile the live practice data with the AragoCor operating
-- model (Site Inputs + Expense Controls sheets). Idempotent; this file is
-- emptied after it has been applied so later deploys never overwrite
-- in-app edits.
UPDATE budgets SET amount = 215389 WHERE category = 'FOB & Freight';
UPDATE budgets SET amount = 5000 WHERE category = 'Marketing';
UPDATE minerals SET price_per_unit = 161.94, description = 'Marine oolitic aragonite as discharged from vessel. Valued at landed cost: $5,319,323 obligation over 32,850 t = $161.94/t (operating model, Site Inputs E).' WHERE code = 'ARG-RAW';
UPDATE minerals SET price_per_unit = 7.5, description = 'Launch SKU for aquarium / landscape / ag channels. 40 bags = 1 short ton. PRICE UNVERIFIED — $7.50/bag equals the operating model''s $300/t upside case; no quoted bag price exists yet.' WHERE code = 'ARG-50';
UPDATE expenses SET site_code = 'CA-STK-01' WHERE site_code = 'Stockton';
UPDATE mine_sites SET notes = 'Raw material source. Landed obligation $5,319,323 (FOB $3,077,040 + ocean freight $2,242,283) over ~32,850 t; $150,000 paid to date. Paid down monthly.' WHERE name = 'Ocean Source — Marine Aragonite';
