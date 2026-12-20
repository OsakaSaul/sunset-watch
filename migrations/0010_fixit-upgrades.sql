-- Row 6041 (2026-12-20): Fix-it upgrade pull requests (runtimes, runner images, packages) and the repair loop.
-- kind: api | runtime | runner | package. base_sha: the default-branch commit the pull request started from (a check that
-- failed there too is not this change). head_sha: the branch's newest commit Scriptsold wrote. repairs: follow-up commits
-- made, never more than 2. repair_note: set once the loop said its last word (green | base-fails | stopped).
ALTER TABLE fixit_prs ADD COLUMN kind TEXT NOT NULL DEFAULT 'api';
ALTER TABLE fixit_prs ADD COLUMN base_sha TEXT;
ALTER TABLE fixit_prs ADD COLUMN head_sha TEXT;
ALTER TABLE fixit_prs ADD COLUMN repairs INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixit_prs ADD COLUMN repair_note TEXT;
