-- Migration 0007 (WP-8): the website's inbound key moves to connection_keys,
-- with the other keys for outside services, which a backup never carries.
-- This only copies it: the settings row stays, so a Worker rolled back to
-- before this change still finds the key it knows. The new code reads and
-- writes connection_keys only, and the backup leaves the old row out; clearing
-- it waits for A10. A key already in connection_keys is left as it is, so
-- running this again changes nothing.
INSERT INTO connection_keys (name, value, updated_by, updated_at)
SELECT 'inbound_key', value, updated_by, updated_at FROM settings
 WHERE key = 'inbound_key' AND value IS NOT NULL AND value != ''
ON CONFLICT (name) DO NOTHING;
