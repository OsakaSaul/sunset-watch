-- Row 5919 (2026-12-19): Scriptsold accounts keep projects. A project is a saved scan target: a public GitHub repository
-- (owner/repo), a website address, or the names of dependency files plus the package names and versions read from them.
-- Code is never stored. result_json is the latest server-side check; project_changes holds what a check found changed,
-- until the weekly-at-most digest email takes it (outbox_id set).
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL,
  kind TEXT NOT NULL,                   -- repo | site | manifest
  name TEXT NOT NULL,                   -- owner/repo, the domain, or the file names
  target TEXT NOT NULL,                 -- repo: owner/repo; site: the https address; manifest: '' (see inputs_json)
  inputs_json TEXT NOT NULL DEFAULT '{}', -- manifest: { files, packages, runtimes } (names and versions only)
  result_json TEXT,                     -- the latest check: { checked_at, items, notes, partial }
  checked_at TEXT,
  check_error TEXT,                     -- the last check that could not finish, in words; null when the last one did
  watched INTEGER NOT NULL DEFAULT 0,
  share_token TEXT UNIQUE,              -- the random part of the public read-only link, null when not shared
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX projects_subscriber ON projects (subscriber_id, id);
CREATE INDEX projects_watch ON projects (watched, checked_at);

CREATE TABLE project_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  subscriber_id INTEGER NOT NULL,
  change_json TEXT NOT NULL,            -- { project, kind, changes: [...] }
  created_at TEXT NOT NULL,
  outbox_id INTEGER                     -- the digest email that carried it; null = waiting
);
CREATE INDEX project_changes_waiting ON project_changes (outbox_id, subscriber_id);
CREATE INDEX project_changes_subscriber ON project_changes (subscriber_id);
