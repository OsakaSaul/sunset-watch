-- Row 5965 (2026-12-19): Scriptsold Fix-it pull requests (dormant until FIXIT_ENABLED is "1").
-- projects.fixit_enabled: the owner pressed "Enable Fix-it" for this repository on scriptsold.com/projects (key 1 of 2;
-- key 2 is installing the Scriptsold Fix-it App on the repository). fixit_prs: one row per repository and API, so a pull
-- request the owner closed is never opened again. No code, file content or token is stored.
ALTER TABLE projects ADD COLUMN fixit_enabled INTEGER NOT NULL DEFAULT 0;
CREATE TABLE fixit_prs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo TEXT NOT NULL,          -- owner/repo, lower case
  api_id TEXT NOT NULL,
  branch TEXT NOT NULL,        -- scriptsold/fix-<api>
  number INTEGER,
  state TEXT NOT NULL,         -- open | closed | merged
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  UNIQUE (repo, api_id)
);
CREATE INDEX fixit_prs_branch ON fixit_prs (repo, branch);
