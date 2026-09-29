-- Migration 0001: the two statements that were in worker/patches/live.sql
-- when migrations replaced it (WP-1). Both are safe to run again on a
-- database that already has them, which the live one does.

-- 2026-09-28 · spend is logged, not queued: anything still waiting for a vote is on the books.
UPDATE expenses SET status = 'approved' WHERE status = 'pending';

-- AragoCor's GA4 property (Marketing → Website). DO NOTHING: once set, the page
-- owns it, and a later change there is never undone by a deploy.
INSERT INTO settings (key, value) VALUES ('ga_property_id', '555034543') ON CONFLICT (key) DO NOTHING;
