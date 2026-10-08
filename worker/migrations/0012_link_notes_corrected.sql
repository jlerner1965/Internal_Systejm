-- Migration 0012 (8 Oct 2026): three notes migration 0011 put on Assets →
-- Links, corrected (found by the review of #52, after it merged):
--   - The website status check's "ok" covers its enquiries database and its
--     email only; the link to this system is reported beside it but does not
--     count (aragocor-site api/health.js).
--   - The website began passing enquiries here on 28–29 Sep 2026, not 29 Sep.
--   - The old site's document requests may be gone: the website removed that
--     table on 13 Sep 2026 if it was empty.
-- A note is changed only while it still reads exactly as 0011 wrote it, so
-- anything the team has written there is left alone. Safe to run again.
UPDATE asset_links
   SET notes = 'Says "ok": true when the website, its enquiries database and its email work. Under "checks", "internal": "ok" means it can also pass enquiries to this system; that one does not count towards "ok".'
 WHERE url = 'https://www.aragocorminerals.com/api/health'
   AND notes = 'Says "ok": true when the website, its enquiries database, its email and its link to this system all work.';

UPDATE asset_links
   SET notes = 'The public site. Its enquiry form puts each lead on Leads & customers (from 28–29 Sep 2026; earlier ones are in the website''s enquiries database).'
 WHERE url = 'https://www.aragocorminerals.com/'
   AND notes = 'The public site. Its enquiry form puts each lead on Leads & customers (from 29 Sep 2026; earlier ones are in the website''s enquiries database).';

UPDATE asset_links
   SET notes = 'Every website enquiry since 8 Aug 2026 (table leads), and any document requests from the old site (table document_requests, if it is still there). This system has them only from 28–29 Sep 2026; docs/launch/earlier-website-enquiries.md brings in the earlier ones.'
 WHERE url = 'https://supabase.com/dashboard/project/gvzaeqzpxukrrmgurclq'
   AND notes = 'Every website enquiry since 8 Aug 2026 (table leads), and the old site''s document requests (table document_requests). This system has them only from 29 Sep 2026.';
