-- Row 6260: the move tracker (Team). A move is one thing that is ending (an API, a runtime version, a deprecated package
-- or an old library), picked from a finding or the calendar, tracked across every project of the team. The state of each
-- project comes from its scans and from Fix-it pull requests, never from a box someone ticks.
-- subscriber_id is the team owner: a move belongs to the team, and goes with the owner's account.
CREATE TABLE moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL,        -- the team owner
  started_by TEXT NOT NULL,              -- the address that started it (the owner or a member)
  subject_json TEXT NOT NULL,            -- { kind: api|runtime|package|library, id, name, product, eco, fixit_id, source: finding|calendar }
  title TEXT NOT NULL,
  end_date TEXT,                         -- ISO date the thing ends; null when no date is announced
  track_json TEXT NOT NULL DEFAULT '{}', -- { "<project id>": { name, first_seen, places_at_start, gone_at, gone_scan } }
  reminded_json TEXT NOT NULL DEFAULT '[]', -- [ "60@2027-03-01", ... ] thresholds already sent for that end date
  share_token TEXT UNIQUE,               -- the read-only link, null when off
  finished_at TEXT,                      -- set once every project in it is checked gone
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX moves_subscriber ON moves (subscriber_id, id);
CREATE INDEX moves_open ON moves (finished_at, end_date);

-- A finished move's dated record, hash-chained per team (prev_hash), copied into each of its projects' exit-plan
-- evidence packs as moves.json.
CREATE TABLE move_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL,        -- the team owner
  move_id INTEGER NOT NULL UNIQUE,
  record_json TEXT NOT NULL,
  hash TEXT NOT NULL,                    -- SHA-256 of prev_hash + record_json
  prev_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX move_records_subscriber ON move_records (subscriber_id, id);
