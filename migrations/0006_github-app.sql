-- Row 5958 (2026-12-19): the Scriptsold GitHub App made with GitHub's App manifest flow. One row, written once by
-- scriptsold.com/github/setup/done when GitHub hands over the new App. app_id, slug and owner are public facts; the
-- private key and the webhook secret are only in `sealed` (AES-GCM with a key derived from the Worker's APP_SECRET), so
-- a read of this table shows no usable key.
CREATE TABLE github_app (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  app_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  owner TEXT NOT NULL,
  sealed TEXT NOT NULL,
  created_at TEXT NOT NULL
);
