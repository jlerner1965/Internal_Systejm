-- Migration 0011 (James, 8 Oct 2026: "populate the internal system with
-- relevant data"): Assets → Domains and Links start with what the company
-- already owns and uses, found where it lives rather than typed from memory.
--
-- Domains: the eight AragoCor domains connected to the company's Vercel
-- account. Registrar, expiry date and name servers come from the public
-- registry (RDAP) on 8 Oct 2026; what each one does was seen by opening it.
-- Auto-renew is left off because nobody has checked it at the registrar:
-- off, a domain is flagged 30 days before it lapses, which is the safe way
-- round. Whoever checks it ticks it.
--
-- Links: the places the team goes to for this business, each opened on
-- 8 Oct 2026. No login is in any of them.
--
-- Add-only; safe to run again. A domain already listed keeps what the team
-- wrote (UNIQUE on the domain), and a link is added only when no link to the
-- same address is there (case and a trailing slash aside).
INSERT INTO domains (domain, registrar, expires_on, auto_renew, dns_host, purpose, notes) VALUES
  ('aragocorminerals.com', 'Hostinger', '2027-10-24', 0, 'Hostinger',
   'The website (www.aragocorminerals.com, served by Vercel) and company email (info@aragocorminerals.com, Hostinger mail)',
   'Registered 24 Oct 2025. If it lapses, the website and every company email address stop. Registrar, expiry and name servers from the public registry on 8 Oct 2026; auto-renew not checked yet.'),
  ('aragonitesand.com', 'Cloudflare', '2027-09-13', 0, 'Cloudflare',
   'Forwards to the aragonite sand page (www.aragocorminerals.com/aragonite-sand)',
   'Registered 13 Sep 2026. Registrar, expiry and name servers from the public registry on 8 Oct 2026; auto-renew not checked yet.'),
  ('aragonitesoil.com', 'Wix', '2027-05-23', 0, 'Wix',
   'Forwards to the soil amendment page (www.aragocorminerals.com/aragonite-soil-amendment)',
   'Registered 23 May 2026; the first of these to come up for renewal. Registrar, expiry and name servers from the public registry on 8 Oct 2026; auto-renew not checked yet.'),
  ('aragonitewater.com', 'Cloudflare', '2027-09-09', 0, 'Cloudflare',
   'Forwards to the water treatment media page (www.aragocorminerals.com/calcium-carbonate-water-treatment-media)',
   'Registered 9 Sep 2026. Registrar, expiry and name servers from the public registry on 8 Oct 2026; auto-renew not checked yet.'),
  ('aragonitefeed.com', 'Cloudflare', '2027-09-13', 0, 'Cloudflare',
   'Forwards to the animal feed page (www.aragocorminerals.com/aragonite-for-animal-feed)',
   'Registered 13 Sep 2026. Registrar, expiry and name servers from the public registry on 8 Oct 2026; auto-renew not checked yet.'),
  ('aragonitecalcium.com', 'Cloudflare', '2027-09-09', 0, 'Cloudflare',
   'Forwards to the bulk calcium carbonate page (www.aragocorminerals.com/bulk-calcium-carbonate-supplier)',
   'Registered 9 Sep 2026. Registrar, expiry and name servers from the public registry on 8 Oct 2026; auto-renew not checked yet.'),
  ('aragoniteglass.com', 'Cloudflare', '2027-09-13', 0, 'Cloudflare',
   'Forwards to the glass manufacturing page (www.aragocorminerals.com/calcium-carbonate-for-glass-manufacturing)',
   'Registered 13 Sep 2026. Registrar, expiry and name servers from the public registry on 8 Oct 2026; auto-renew not checked yet.'),
  ('aragoniteplastic.com', 'Cloudflare', '2027-09-13', 0, 'Cloudflare',
   'Forwards to the plastics page (www.aragocorminerals.com/calcium-carbonate-for-plastics)',
   'Registered 13 Sep 2026. Registrar, expiry and name servers from the public registry on 8 Oct 2026; auto-renew not checked yet.')
ON CONFLICT (domain) DO NOTHING;

INSERT INTO asset_links (title, url, category, owner, notes)
SELECT v.column1, v.column2, v.column3, v.column4, v.column5
  FROM (VALUES
    ('Opportunity engine: open RFPs and tenders', 'https://aragocor-opportunity-engine.vercel.app/', 'Sales & bids', 'James',
     'Open procurement notices from SAM.gov, CanadaBuys, EU TED and the World Bank, matched to AragoCor grades and dropped when their deadline passes, plus 31 more portals to log RFPs from. Signs in with the team password, which is never kept here.'),
    ('Website: www.aragocorminerals.com', 'https://www.aragocorminerals.com/', 'Marketing', 'James',
     'The public site. Its enquiry form puts each lead on Leads & customers (from 29 Sep 2026; earlier ones are in the website''s enquiries database).'),
    ('Website status check', 'https://www.aragocorminerals.com/api/health', 'IT & accounts', 'James',
     'Says "ok": true when the website, its enquiries database, its email and its link to this system all work.'),
    ('Google Analytics: the website', 'https://analytics.google.com/analytics/web/#/p555034543/reports/intelligenthome', 'Marketing', NULL,
     'Property 555034543, the one Marketing → Website reads each morning.'),
    ('Technical data sheets: master and four grades', 'https://www.aragocorminerals.com/technical-data-sheet', 'Compliance', NULL,
     'TDS-OA-001 Rev B (the master) and the grade sheets TDS-AG-001 (AG-CAL), TDS-GL-001 (GL-CAL), TDS-WT-001 (WT-CAL) and TDS-PL-001 (PL-CAL). A figure marked "representative analysis" is a lab result on a sample, never a guaranteed minimum. The PDFs are on Assets → From the website.'),
    ('OMRI listings: crop fertilizer and livestock feed material', 'https://www.aragocorminerals.com/omri-listed-calcium-carbonate', 'Compliance', NULL,
     'avw-23214, crop fertilizer: listed 26 Jun 2026, expires 1 Sep 2027 (certificate CERT-OA-001). avw-23215, livestock feed material. Write "OMRI Listed": never "OMRI certified" or "approved", and never stretch the crop listing to feed, food or drinking water.'),
    ('Website enquiries database (Supabase)', 'https://supabase.com/dashboard/project/gvzaeqzpxukrrmgurclq', 'IT & accounts', 'James',
     'Every website enquiry since 8 Aug 2026 (table leads), and the old site''s document requests (table document_requests). This system has them only from 29 Sep 2026.'),
    ('Website code (GitHub)', 'https://github.com/jlerner1965/aragocor-site', 'IT & accounts', 'James',
     'The site''s pages, its enquiry form, and data/technical-values.json, the approved technical figures every page and PDF must match.'),
    ('Internal system code (GitHub)', 'https://github.com/jlerner1965/Internal_Systejm', 'IT & accounts', 'James',
     'This system. A change goes live when it is merged to main; docs/OPERATIONS.md says how it runs and how to get everything back.'),
    ('Opportunity engine code (GitHub)', 'https://github.com/jlerner1965/aragocor-opportunity-engine', 'IT & accounts', 'James', NULL)
  ) AS v
 WHERE NOT EXISTS (SELECT 1 FROM asset_links l WHERE lower(rtrim(l.url, '/')) = lower(rtrim(v.column2, '/')));
