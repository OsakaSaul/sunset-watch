-- Row 6010 (2026-12-20): Scriptsold Runtime Watch. A project may get a runtime key (only its SHA-256 is kept); the
-- open-source watchers (github.com/OsakaSaul/scriptsold-runtime) or a log hookup send, for each API answer that carries a
-- deprecation signal, ONLY: host, path template, method, status, the signal headers' text and the time. Never a body,
-- a query string, a request header, a key or user data.
-- runtime_signals: one row per project, host, path template and kind; first_seen, last_seen and the summed count.
-- runtime_candidates: every host + path first seen in anyone's traffic, HELD until a person reads the vendor's own notice
-- and adds it to data/registry.json with `npm run entry` (nothing here is ever published by itself).
ALTER TABLE projects ADD COLUMN runtime_key_hash TEXT;
CREATE UNIQUE INDEX projects_runtime_key ON projects (runtime_key_hash);

CREATE TABLE runtime_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  subscriber_id INTEGER NOT NULL,
  host TEXT NOT NULL,          -- lower case, no port
  path TEXT NOT NULL,          -- template: ids, numbers and tokens replaced by :id; no query string
  kind TEXT NOT NULL,          -- sunset | deprecation | link | gone | warning | vendor
  method TEXT NOT NULL DEFAULT '',
  status INTEGER,
  detail TEXT NOT NULL DEFAULT '', -- the header text as the API sent it (at most 300 characters)
  date TEXT,                   -- the date the header gives, YYYY-MM-DD, when it gives one
  api_id TEXT,                 -- the registry API whose host this is, when listed
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, host, path, kind)
);
CREATE INDEX runtime_signals_subscriber ON runtime_signals (subscriber_id, project_id);

CREATE TABLE runtime_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  host TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  date TEXT,
  api_id TEXT,
  status TEXT NOT NULL DEFAULT 'held', -- held | sourced | dismissed (changed by a person only)
  projects INTEGER NOT NULL DEFAULT 1, -- how many projects reported it
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  UNIQUE (host, path, kind)
);
CREATE INDEX runtime_candidates_status ON runtime_candidates (status, last_seen);
