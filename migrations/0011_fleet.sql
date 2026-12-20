-- Row 6043: white-label settings and the Fleet report share link, one row per account (subscriber).
-- The logo itself is in the BRAND KV namespace (logo:<subscriber_id>:png for pages, logo:<subscriber_id>:jpg for PDFs);
-- logo_w/logo_h/logo_components describe the JPEG, logo_version changes with every upload so pages never show an old one.
CREATE TABLE brands (
  subscriber_id INTEGER PRIMARY KEY,
  company TEXT NOT NULL DEFAULT '',
  accent TEXT NOT NULL DEFAULT '#0969da',
  logo_version INTEGER NOT NULL DEFAULT 0,
  logo_w INTEGER,
  logo_h INTEGER,
  logo_components INTEGER,
  fleet_share_token TEXT UNIQUE,
  updated_at TEXT NOT NULL
);
