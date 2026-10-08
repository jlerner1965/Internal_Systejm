-- Website enquiries from before the website passed them to the internal
-- system, one row per company, in the columns of Leads & customers →
-- Import from Excel or CSV. Read-only.
WITH settings AS (
  -- The first enquiry the internal system received from the website. Earlier
  -- ones are only here. Change it if Leads & customers shows an earlier one.
  SELECT timestamptz '2026-09-28 00:00 America/Los_Angeles' AS forwarding_began
),
rules AS (
  -- How the internal system names a company from a form (worker/src/leads.js):
  -- the name given, unless it is a placeholder or a free-mail domain; else the
  -- email's domain, unless it is free mail; else the person; else the address.
  SELECT '^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|proton|protonmail|gmx|mail|yandex|zoho|comcast|att|sbcglobal|verizon)\.[a-z.]+$' AS free_mail,
         '^(n/?a|none|-{1,2}|self|individual|personal|home|private|test)$' AS placeholder
),
enquiries AS (
  SELECT l.created_at,
         nullif(btrim(regexp_replace(coalesce(l.company, ''), '\s+', ' ', 'g')), '') AS given,
         nullif(btrim(l.full_name), '') AS person,
         lower(btrim(l.work_email)) AS email,
         nullif(btrim(l.phone), '') AS phone,
         nullif(btrim(l.industry), '') AS industry,
         -- What they asked for, as the website now writes it for the internal system.
         to_char(l.created_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') || ': '
           || CASE l.interest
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
                nullif(btrim(l.details), ''))
           AS ask,
         nullif(concat_ws(' · ',
           nullif(btrim(l.source_page), ''),
           nullif(concat_ws(' / ', nullif(l.utm_source, ''), nullif(l.utm_medium, ''), nullif(l.utm_campaign, '')), '')), '') AS came_from
    FROM public.leads l, settings s
   WHERE l.created_at < s.forwarding_began
),
named AS (
  SELECT e.*,
         coalesce(
           CASE WHEN e.given !~* r.placeholder AND e.given !~* r.free_mail THEN e.given END,
           CASE WHEN split_part(e.email, '@', 2) <> '' AND split_part(e.email, '@', 2) !~* r.free_mail THEN split_part(e.email, '@', 2) END,
           e.person,
           e.email) AS company
    FROM enquiries e, rules r
),
grouped AS (
  -- The first enquiry from a company gives its contact; the others are noted.
  SELECT n.*, lower(n.company) AS company_key,
         first_value(n.email) OVER (PARTITION BY lower(n.company) ORDER BY n.created_at) AS first_email
    FROM named n
)
SELECT
  (array_agg(company ORDER BY created_at))[1] AS "Company",
  left((array_agg(person ORDER BY created_at))[1], 200) AS "Contact person",
  (array_agg(email ORDER BY created_at))[1] AS "Email",
  left((array_agg(phone ORDER BY created_at) FILTER (WHERE phone IS NOT NULL))[1], 60) AS "Phone",
  '' AS "Website",
  '' AS "Location",
  '' AS "Billing address",
  (array_agg(industry ORDER BY created_at) FILTER (WHERE industry IS NOT NULL))[1] AS "Segment",
  'Website' AS "Where they came from",
  '' AS "Owner",
  'Lead' AS "Stage",
  -- The import takes up to 2,000 characters here and 4,000 in the notes.
  left(string_agg(ask, E'\n\n' ORDER BY created_at), 2000) AS "What they asked for",
  left(concat_ws(E'\n',
    'From the website''s enquiries database: ' || count(*) || CASE count(*) WHEN 1 THEN ' enquiry' ELSE ' enquiries' END
      || CASE count(*) WHEN 1 THEN ', on ' ELSE ', the first on ' END
      || to_char(min(created_at) AT TIME ZONE 'America/Los_Angeles', 'FMDD Mon YYYY')
      || ', from before the website passed enquiries to this system.',
    nullif('Also from: ' || string_agg(DISTINCT concat_ws(', ', person, email, phone), '; ')
      FILTER (WHERE email <> first_email), 'Also from: '),
    nullif('Pages and campaigns: ' || string_agg(DISTINCT came_from, '; '), 'Pages and campaigns: ')), 4000) AS "Notes"
FROM grouped
GROUP BY company_key
ORDER BY min(created_at);
