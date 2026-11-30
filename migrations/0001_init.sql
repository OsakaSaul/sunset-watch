-- Sunset Watch: initial schema (task S2). All times are UTC ISO 8601 text written by the code, never by SQL.
-- No foreign-key constraints: deletes are explicit and tested. Every index below exists because a job or a
-- request runs a query that needs it (D1's free quota counts rows scanned).

-- A mirror of data/registry.json for queries. The JSON file stays the source of truth.
CREATE TABLE services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL,                 -- ended | scheduled | moved
  date TEXT,                            -- ISO date, null for moved
  summary TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_read_on TEXT NOT NULL,
  quote TEXT,                           -- verbatim text from the notice; null for the 22 starting entries
  replacement_state TEXT NOT NULL,      -- none | mapped | unverified
  replacement_url TEXT,
  replacement_note TEXT,
  unverified_note TEXT,
  has_page INTEGER NOT NULL DEFAULT 0,  -- 1 when https://scriptsold.com/dead/<id>/ exists
  registry_rev TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One row per change to a service. The unique key makes sync and reminders safe to repeat.
CREATE TABLE service_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- new | update | source_moved | reminder
  old_json TEXT,
  new_json TEXT NOT NULL,
  new_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (service_id, kind, new_hash)
);
CREATE INDEX service_events_created ON service_events (created_at);
CREATE INDEX service_events_service ON service_events (service_id, created_at);

CREATE TABLE subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,           -- lower case
  status TEXT NOT NULL,                 -- pending | confirmed | unsubscribed | bounced | complained
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  unsubscribed_at TEXT,
  prev_status TEXT,                     -- what Undo restores, for 24 hours
  pending_until TEXT                    -- unconfirmed subscribers are deleted after this
);
CREATE INDEX subscribers_pending ON subscribers (status, pending_until);

CREATE TABLE watches (
  subscriber_id INTEGER NOT NULL,
  service_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (subscriber_id, service_id)
);
CREATE INDEX watches_service ON watches (service_id);

-- Confirm and sign-in tokens are not stored: a token is "<id>.<HMAC of purpose and id>" and is rebuilt
-- when the email is sent. This row holds only what is needed to expire it and to use it once.
CREATE TABLE tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL,
  purpose TEXT NOT NULL,                -- confirm | signin
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX tokens_expires ON tokens (expires_at);
CREATE INDEX tokens_subscriber ON tokens (subscriber_id);

-- The session cookie value is random and only its SHA-256 is stored.
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  subscriber_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_expires ON sessions (expires_at);
CREATE INDEX sessions_subscriber ON sessions (subscriber_id);

-- At most one delivery per subscriber per event.
CREATE TABLE delivered_events (
  subscriber_id INTEGER NOT NULL,
  event_id INTEGER NOT NULL,
  outbox_id INTEGER,
  PRIMARY KEY (subscriber_id, event_id)
);

-- Every email. The body is rendered when it is sent, from payload_json. "accepted" means SES accepted it.
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER,
  to_email TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- confirm | signin | alert | maintainer
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,                 -- queued | sending | accepted | failed | cancelled
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  lease_until TEXT,
  ses_message_id TEXT,
  error_class TEXT,
  error_text TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX outbox_due ON outbox (status, next_attempt_at);
CREATE INDEX outbox_sent ON outbox (status, sent_at);
CREATE INDEX outbox_address ON outbox (to_email, created_at);
CREATE INDEX outbox_subscriber ON outbox (subscriber_id);

-- Keyed hashes of addresses that must not be mailed (unsubscribed, bounced, complained).
CREATE TABLE suppressions (
  email_hmac TEXT PRIMARY KEY,
  reason TEXT NOT NULL,                 -- unsubscribe | bounce | complaint
  created_at TEXT NOT NULL
);

-- The monthly re-check of each source.
CREATE TABLE source_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  http_status INTEGER,
  final_url TEXT,
  text_hash TEXT,
  quote_found INTEGER,                  -- null when the entry has no quote
  result TEXT NOT NULL,                 -- unchanged | changed | moved | unreachable | blocked | dead | skipped
  note TEXT
);
CREATE INDEX source_checks_service ON source_checks (service_id, checked_at);
CREATE INDEX source_checks_run ON source_checks (run_id);

-- One row per cron job: when it is next due, a lease so ticks never overlap, and the last error.
CREATE TABLE jobs (
  name TEXT PRIMARY KEY,
  state_json TEXT NOT NULL DEFAULT '{}',
  next_due_at TEXT,
  lease_until TEXT,
  last_run_at TEXT,
  last_error TEXT
);

-- The "request a service" form. No email address is collected.
CREATE TABLE service_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT,
  created_at TEXT NOT NULL
);
