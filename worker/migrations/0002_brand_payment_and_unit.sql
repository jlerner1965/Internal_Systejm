-- Migration 0002 (WP-11): the brand record carries the "How to pay" details
-- that invoices print, and the unit the business sells by. Both are filled in
-- on Settings → Brand. A row with neither reads as empty payment details and
-- the metric ton, which is today's maths, so nothing changes until someone
-- fills them in.
ALTER TABLE brand_config ADD COLUMN payment_json TEXT;
ALTER TABLE brand_config ADD COLUMN sales_unit TEXT;
