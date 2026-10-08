-- The old website's document requests (people who gave their details to
-- download a data sheet or white paper, August 2026), one row per company,
-- in the columns of Leads & customers → Import from Excel or CSV. None of
-- them ever reached the internal system. Read-only.
WITH rules AS (
  -- How the internal system names a company from a form (worker/src/leads.js).
  SELECT '^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|proton|protonmail|gmx|mail|yandex|zoho|comcast|att|sbcglobal|verizon)\.[a-z.]+$' AS free_mail,
         '^(n/?a|none|-{1,2}|self|individual|personal|home|private|test)$' AS placeholder
),
requests AS (
  SELECT d.created_at,
         nullif(btrim(regexp_replace(coalesce(d.company, ''), '\s+', ' ', 'g')), '') AS given,
         nullif(btrim(d.full_name), '') AS person,
         lower(btrim(d.work_email)) AS email,
         nullif(btrim(d.phone), '') AS phone,
         nullif(btrim(d.country), '') AS country,
         nullif(btrim(d.job_title), '') AS job_title,
         to_char(d.created_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') || ': Document request — '
           || coalesce(nullif(btrim(d.document_title), ''), d.document_slug)
           || concat_ws(E'\n', '',
                'Application: ' || nullif(btrim(d.application), ''),
                'Annual volume: ' || nullif(btrim(d.annual_volume), ''),
                nullif(btrim(d.notes), ''))
           AS ask
    FROM public.document_requests d
),
named AS (
  SELECT q.*,
         coalesce(
           CASE WHEN q.given !~* r.placeholder AND q.given !~* r.free_mail THEN q.given END,
           CASE WHEN split_part(q.email, '@', 2) <> '' AND split_part(q.email, '@', 2) !~* r.free_mail THEN split_part(q.email, '@', 2) END,
           q.person,
           q.email) AS company
    FROM requests q, rules r
),
grouped AS (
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
  left((array_agg(country ORDER BY created_at) FILTER (WHERE country IS NOT NULL))[1], 120) AS "Location",
  '' AS "Billing address",
  '' AS "Segment",
  'Website' AS "Where they came from",
  '' AS "Owner",
  'Lead' AS "Stage",
  left(string_agg(ask, E'\n\n' ORDER BY created_at), 2000) AS "What they asked for",
  left(concat_ws(E'\n',
    'From the old website''s document requests: ' || count(*) || CASE count(*) WHEN 1 THEN ' request, on ' ELSE ' requests, the first on ' END
      || to_char(min(created_at) AT TIME ZONE 'America/Los_Angeles', 'FMDD Mon YYYY') || '.',
    nullif('Job title: ' || (array_agg(job_title ORDER BY created_at) FILTER (WHERE job_title IS NOT NULL))[1], 'Job title: '),
    nullif('Also from: ' || string_agg(DISTINCT concat_ws(', ', person, job_title, email, phone), '; ')
      FILTER (WHERE email <> first_email), 'Also from: ')), 4000) AS "Notes"
FROM grouped
GROUP BY company_key
ORDER BY min(created_at);
