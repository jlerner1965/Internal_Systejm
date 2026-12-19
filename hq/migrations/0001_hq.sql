CREATE TABLE IF NOT EXISTS hq_items (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('site','sponsor')),
 title TEXT NOT NULL,
 town TEXT NOT NULL DEFAULT '',
 town_key TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL,
 priority TEXT NOT NULL DEFAULT 'normal',
 contact TEXT NOT NULL DEFAULT '',
 email TEXT NOT NULL DEFAULT '',
 monthly_cents INTEGER NOT NULL DEFAULT 0 CHECK(monthly_cents >= 0),
 followup TEXT NOT NULL DEFAULT '',
 renewal TEXT NOT NULL DEFAULT '',
 next_action TEXT NOT NULL DEFAULT '',
 source TEXT NOT NULL DEFAULT '',
 notes TEXT NOT NULL DEFAULT '',
 actor TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS hq_one_active_sponsor_per_town ON hq_items(town_key) WHERE kind='sponsor' AND status='active';
CREATE INDEX IF NOT EXISTS hq_kind_status ON hq_items(kind,status);
CREATE TABLE IF NOT EXISTS hq_history (
 event_id INTEGER PRIMARY KEY AUTOINCREMENT,
 item_id TEXT NOT NULL REFERENCES hq_items(id),
 kind TEXT NOT NULL,
 title TEXT NOT NULL,
 previous_status TEXT,
 new_status TEXT NOT NULL,
 actor TEXT NOT NULL,
 event_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS hq_insert_log AFTER INSERT ON hq_items BEGIN
 INSERT INTO hq_history(item_id,kind,title,previous_status,new_status,actor,event_at) VALUES(NEW.id,NEW.kind,NEW.title,NULL,NEW.status,NEW.actor,NEW.updated_at);
END;
CREATE TRIGGER IF NOT EXISTS hq_update_log AFTER UPDATE ON hq_items BEGIN
 INSERT INTO hq_history(item_id,kind,title,previous_status,new_status,actor,event_at) VALUES(NEW.id,NEW.kind,NEW.title,OLD.status,NEW.status,NEW.actor,NEW.updated_at);
END;
