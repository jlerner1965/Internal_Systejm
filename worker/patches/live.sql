-- Documents module — data migration for the live D1 database.
--
-- The tables themselves arrive with schema.sql (regenerated from
-- server/src/schema.js by scripts/make-seed-sql.js and applied by the
-- Deploy to Cloudflare action's schema step, all CREATE TABLE IF NOT EXISTS).
-- This file carries the two data steps that live in JS on the Express side
-- (seedDocumentsModule in server/src/schema.js) and so have no D1 equivalent.
--
-- Both statements are idempotent — re-running them changes nothing.
-- Apply with: Deploy to Cloudflare, seed: skip.

-- 1. Brand config version 1, active. Values generated from
--    client/src/brand/brand.config.ts via server/src/brand-defaults.json;
--    not transcribed by hand. OR IGNORE so a re-run cannot create a second
--    active version (idx_brand_config_active enforces one).
INSERT OR IGNORE INTO brand_config
  (version, effective_from, is_active, logo_full_url, logo_knockout_url,
   logo_mark_url, colors_json, type_json, company_json,
   legal_footer_text, legal_footer_internal, updated_by, updated_at)
VALUES (
  1,
  '2026-09-02',
  1,
  '/brand/aragocor-logo.png',
  NULL,
  NULL,
  '{"ink":"#0E3540","abyss":"#0D141C","tide":"#526A70","shore":"#7C97A0","sand":"#D7C59C","bone":"#F7F4ED","paper":"#FFFFFF","aqua":"#42A7B9","leaf":"#49613C"}',
  '{"heading":{"family":"Source Serif 4","fallback":"Times-Roman","officeFallback":"Georgia","weight":600,"letterSpacing":-0.15},"body":{"family":"Inter","fallback":"Helvetica","officeFallback":"Calibri","weight":400,"size":10.5,"lineHeight":1.45},"eyebrow":{"family":"IBM Plex Mono","fallback":"Courier","officeFallback":"Consolas","size":8,"letterSpacing":0.96,"transform":"uppercase","color":"#7C97A0"},"data":{"family":"Inter","fallback":"Helvetica","officeFallback":"Calibri","size":9.5,"tabularFigures":true}}',
  '{"legalName":"AragoCor Minerals LLC","displayName":"AragoCor Minerals","address":{"line1":"2453 Grand Canal Blvd.","line2":"Ste 200","city":"Stockton","state":"CA","postal":"95207","country":"USA"},"phone":"+1 (209) 487-0110","email":"info@aragocorminerals.com","web":"aragocorminerals.com","siteCode":"CA-STK-01","descriptor":"Bahamian-origin oolitic aragonite supplied for industrial and agricultural applications."}',
  'AragoCor Minerals LLC · 2453 Grand Canal Blvd. Ste 200, Stockton, CA 95207 · aragocorminerals.com',
  'AragoCor Minerals LLC — Internal. Not for distribution outside the company.',
  NULL,
  datetime('now')
);

-- 2. Prime the invoice sequence past every INV-YYYY-NNNN the Sales module has
--    already minted into invoices.invoice_number, so the document register can
--    never hand out a number that is already on a customer's invoice.
--    (See 'The INV number space' in docs/document-system-integration.md.)
INSERT INTO doc_sequences (doc_type, year, next_seq)
SELECT 'invoice',
       CAST(substr(invoice_number, 5, 4) AS INTEGER),
       MAX(CAST(substr(invoice_number, -4) AS INTEGER)) + 1
  FROM invoices
 WHERE invoice_number LIKE 'INV-____-____'
 GROUP BY CAST(substr(invoice_number, 5, 4) AS INTEGER)
ON CONFLICT (doc_type, year) DO UPDATE SET next_seq = MAX(next_seq, excluded.next_seq);
