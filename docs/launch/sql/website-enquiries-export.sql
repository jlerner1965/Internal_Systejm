-- The website's enquiries from before it passed them to the internal system,
-- and the old site's document requests (August 2026), one row per company, in
-- the columns of Leads & customers → Import from Excel or CSV. Read-only.
--
-- Companies are named and matched as the internal system names a website
-- enquiry (inboundLead in worker/src/leads.js): one email address is one
-- company, named by its first enquiry; else the name given, unless it is a
-- placeholder or a free-mail domain; else the email's domain, unless it is
-- free mail; else the person, and a second person of the same name is
-- "Name (email)"; else the address.
WITH settings AS (
  -- Enquiries from this moment on reached the internal system. The website
  -- began passing them on 28–29 Sep 2026; 1 Oct is safely after, and a
  -- company already on Leads & customers is skipped by the import anyway.
  SELECT timestamptz '2026-10-01 00:00 America/Los_Angeles' AS forwarding_began
),
rules AS (
  SELECT '^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|proton|protonmail|gmx|mail|yandex|zoho|comcast|att|sbcglobal|verizon)\.[a-z.]+$' AS free_mail,
         '^(n/?a|none|-{1,2}|self|individual|personal|home|private|test)$' AS placeholder
),
-- The website removed document_requests on 13 Sep 2026 if it was empty, so
-- it is read only if it is still there: query_to_xml runs a query given as
-- text. The rows travel as one JSON value, and XMLTABLE gives it back exactly
-- as written (xpath() would hand back "&" as "&amp;").
doc_requests AS (
  SELECT coalesce(x.j, '[]')::json AS rows
    FROM XMLTABLE('/row' PASSING (query_to_xml(
           CASE WHEN to_regclass('public.document_requests') IS NULL THEN 'SELECT NULL::text AS j'
                ELSE 'SELECT json_agg(d)::text AS j FROM (SELECT created_at, document_slug, document_title, full_name, work_email, company, job_title, phone, country, application, annual_volume, notes FROM public.document_requests) d' END,
           false, true, '')) COLUMNS j text PATH 'j') AS x
),
received AS (
  SELECT l.created_at, l.company, l.full_name, l.work_email, l.phone, l.industry,
         NULL::text AS country, NULL::text AS job_title, 'enquiry' AS kind,
         -- What they asked for, as the website now writes it for the internal system.
         CASE l.interest
           WHEN 'bulk-pricing' THEN 'Bulk quote'
           WHEN 'sample' THEN 'Sample request'
           WHEN 'agronomy' THEN 'Agriculture application'
           WHEN 'distribution' THEN 'Wholesale & private-label supply'
           WHEN 'technical-evaluation' THEN 'Technical data package'
           WHEN 'general' THEN 'General enquiry'
           ELSE 'Website enquiry' END
           || coalesce(' — ' || nullif(btrim(l.product), ''), '')
           || concat_ws(E'\n', '',
                'Application: ' || nullif(btrim(l.application), ''),
                'Annual volume: ' || nullif(btrim(l.annual_volume), ''),
                'Tonnage: ' || nullif(btrim(l.tonnage), ''),
                'Packaging: ' || nullif(btrim(l.packaging), ''),
                'Target specification: ' || nullif(btrim(l.target_spec), ''),
                'Particle size: ' || nullif(btrim(l.particle_size), ''),
                'Needed by: ' || nullif(btrim(l.required_date), ''),
                'Current material / supplier: ' || nullif(btrim(l.current_supplier), ''),
                'Deliver to: ' || nullif(btrim(l.destination), ''),
                'Shipping region: ' || nullif(btrim(l.shipping_region), ''),
                'Buying: ' || nullif(btrim(l.purchase_timeline), ''),
                nullif(btrim(l.details), '')) AS asked,
         nullif(concat_ws(' · ',
           nullif(btrim(l.source_page), ''),
           nullif(concat_ws(' / ', nullif(l.utm_source, ''), nullif(l.utm_medium, ''), nullif(l.utm_campaign, '')), '')), '') AS came_from
    FROM public.leads l, settings s
   WHERE l.created_at < s.forwarding_began
  UNION ALL
  SELECT d.created_at, d.company, d.full_name, d.work_email, d.phone, NULL, d.country, d.job_title, 'document request',
         'Document request — ' || coalesce(nullif(btrim(d.document_title), ''), d.document_slug)
           || concat_ws(E'\n', '',
                'Application: ' || nullif(btrim(d.application), ''),
                'Annual volume: ' || nullif(btrim(d.annual_volume), ''),
                nullif(btrim(d.notes), '')),
         NULL
    FROM doc_requests r,
         json_to_recordset(r.rows) AS d(created_at timestamptz, document_slug text, document_title text, full_name text,
           work_email text, company text, job_title text, phone text, country text, application text, annual_volume text, notes text)
),
cleaned AS (
  SELECT created_at, kind, came_from,
         to_char(created_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') || ': ' || asked AS asked,
         nullif(btrim(regexp_replace(coalesce(company, ''), '\s+', ' ', 'g')), '') AS given,
         nullif(btrim(full_name), '') AS person,
         lower(btrim(work_email)) AS email,
         nullif(btrim(phone), '') AS phone,
         nullif(btrim(industry), '') AS industry,
         nullif(btrim(country), '') AS country,
         nullif(btrim(job_title), '') AS job_title
    FROM received
),
named AS (
  SELECT c.*,
         CASE WHEN c.given !~* r.placeholder AND c.given !~* r.free_mail THEN c.given
              WHEN split_part(c.email, '@', 2) <> '' AND split_part(c.email, '@', 2) !~* r.free_mail THEN split_part(c.email, '@', 2) END AS company_name,
         coalesce(c.person, c.email) AS fallback
    FROM cleaned c, rules r
),
-- One email address, one company: the one its first enquiry named.
by_email AS (
  SELECT n.*,
         first_value(n.company_name) OVER w AS email_company,
         first_value(n.fallback) OVER w AS email_fallback,
         min(n.created_at) OVER (PARTITION BY n.email) AS email_first
    FROM named n
  WINDOW w AS (PARTITION BY n.email ORDER BY n.created_at)
),
-- Named after a person: a second address with the same name is its own company.
keyed AS (
  SELECT b.*,
         CASE WHEN b.email_company IS NOT NULL THEN lower(b.email_company) ELSE lower(b.email_fallback) || '|' || b.email END AS company_key,
         CASE WHEN b.email_company IS NOT NULL THEN b.email_company
              WHEN dense_rank() OVER (PARTITION BY b.email_company IS NULL, lower(b.email_fallback) ORDER BY b.email_first, b.email) = 1 THEN b.email_fallback
              ELSE b.email_fallback || ' (' || b.email || ')' END AS company
    FROM by_email b
),
grouped AS (
  SELECT k.*, first_value(k.email) OVER (PARTITION BY k.company_key ORDER BY k.created_at) AS first_email
    FROM keyed k
),
companies AS (
  SELECT (array_agg(company ORDER BY created_at))[1] AS company,
         (array_agg(person ORDER BY created_at))[1] AS person,
         (array_agg(email ORDER BY created_at))[1] AS email,
         -- The first contact's own phone, never someone else's.
         (array_agg(phone ORDER BY created_at) FILTER (WHERE phone IS NOT NULL AND email = first_email))[1] AS phone,
         (array_agg(country ORDER BY created_at) FILTER (WHERE country IS NOT NULL))[1] AS country,
         (array_agg(industry ORDER BY created_at) FILTER (WHERE industry IS NOT NULL))[1] AS industry,
         (array_agg(job_title ORDER BY created_at) FILTER (WHERE job_title IS NOT NULL AND email = first_email))[1] AS job_title,
         string_agg(asked, E'\n\n' ORDER BY created_at) AS asked,
         count(*) FILTER (WHERE kind = 'enquiry') AS enquiries,
         count(*) FILTER (WHERE kind = 'document request') AS requests,
         min(created_at) AS first_at,
         string_agg(DISTINCT concat_ws(', ', person, job_title, email, phone), '; ') FILTER (WHERE email <> first_email) AS others,
         string_agg(DISTINCT came_from, '; ') AS came_from
    FROM grouped
   GROUP BY company_key
),
written AS (
  SELECT c.*,
         concat_ws(E'\n',
           'From the website''s own records: '
             || concat_ws(' and ',
                  nullif(c.enquiries || CASE c.enquiries WHEN 1 THEN ' enquiry' ELSE ' enquiries' END, '0 enquiries'),
                  nullif(c.requests || CASE c.requests WHEN 1 THEN ' document request' ELSE ' document requests' END, '0 document requests'))
             || CASE WHEN c.enquiries + c.requests = 1 THEN ', on ' ELSE ', the first on ' END
             || to_char(c.first_at AT TIME ZONE 'America/Los_Angeles', 'FMDD Mon YYYY')
             || ', from before the website passed them to this system.',
           'Job title: ' || c.job_title,
           'Also from: ' || c.others,
           'Pages and campaigns: ' || c.came_from) AS notes
    FROM companies c
)
-- The import takes up to 2,000 characters for what they asked for and 4,000
-- for the notes, counted as a browser counts them: an emoji is two. Each cap
-- here leaves room for that.
SELECT
  w.company AS "Company",
  left(w.person, 200) AS "Contact person",
  w.email AS "Email",
  left(w.phone, 60) AS "Phone",
  '' AS "Website",
  left(w.country, 120) AS "Location",
  '' AS "Billing address",
  left(w.industry, 120) AS "Segment",
  'Website' AS "Where they came from",
  '' AS "Owner",
  'Lead' AS "Stage",
  left(w.asked, 2000 - (char_length(left(w.asked, 2000)) - char_length(regexp_replace(left(w.asked, 2000), '[\U00010000-\U0010FFFF]', '', 'g')))) AS "What they asked for",
  left(w.notes, 4000 - (char_length(left(w.notes, 4000)) - char_length(regexp_replace(left(w.notes, 4000), '[\U00010000-\U0010FFFF]', '', 'g')))) AS "Notes"
FROM written w
ORDER BY w.first_at;
