-- Migration 0006 (WP-7): the new alert "Something failed: server errors or a
-- nightly job" is on by default. New people on Settings → Notifications get it
-- ticked; this ticks it for the people already there who hear about anything
-- at all (an entry switched off, or with nothing ticked, is left as it is), so
-- somebody hears the first time something breaks. Each can untick it on the
-- same page. Only a well-formed list is touched, the alert is appended
-- (nothing else in the list changes), and a list that has it already is left
-- alone, so running this again changes nothing.
UPDATE notify_recipients
   SET events = json_insert(events, '$[#]', 'system.problem')
 WHERE active = 1 AND json_valid(events) AND json_type(events) = 'array' AND json_array_length(events) > 0
   AND NOT EXISTS (SELECT 1 FROM json_each(notify_recipients.events) WHERE value = 'system.problem');
