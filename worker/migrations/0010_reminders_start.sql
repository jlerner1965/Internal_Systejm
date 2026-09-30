-- Migration 0010 (30 Sep 2026): the reminders of unanswered website
-- enquiries start from the day they go live. Every enquiry already in the
-- system counts as reminded, so switching them on sends no backlog of
-- "enquiry waiting" emails for the fortnight before. The table is made here
-- as well as in the schema, because migrations run before the schema step.
-- Add-only; safe to run again.
CREATE TABLE IF NOT EXISTS reminders_sent (
  kind TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  stage TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, ref_id, stage)
);
INSERT INTO reminders_sent (kind, ref_id, stage)
SELECT 'enquiry', id, 'managers' FROM customer_activities WHERE kind = 'form'
ON CONFLICT (kind, ref_id, stage) DO NOTHING;
