-- Migration 0009 (review items James approved on 30 Sep 2026): a shipped
-- sample records when it reached the customer and by when their feedback is
-- expected, and is chased when that date passes (worker reminders.js).
-- Add-only: two empty columns; no row changes.
ALTER TABLE samples ADD COLUMN delivered_at TEXT;
ALTER TABLE samples ADD COLUMN feedback_due_at TEXT;
