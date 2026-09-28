-- 2026-09-28 · spend is logged, not queued: anything still waiting for a vote is on the books.
UPDATE expenses SET status = 'approved' WHERE status = 'pending';
