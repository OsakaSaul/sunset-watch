-- Row 6055: vendor page watch (src/lib/vendor-pages.js, src/jobs/vendor-pages.js). Up to four pages per vendor (pricing,
-- docs/deprecations, changelog, status), found from the vendor's home page links, read once a week. The last main text is
-- kept gzipped and base64-encoded in text_gz (the Cloudflare account has no R2 enabled; D1 TEXT keeps it cheap).
CREATE TABLE vendor_sites (
  domain TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source TEXT NOT NULL,              -- 'project' (a watched project uses it) or 'graveyard' (official deprecation page)
  seen_at TEXT NOT NULL,             -- last time the vendor list named it
  discovered_at TEXT,                -- when its home page links were read (NULL = not yet)
  discover_status TEXT               -- ok | robots | needs_js | http_<n> | error
);
CREATE TABLE vendor_pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  kind TEXT NOT NULL,                -- pricing | docs | changelog | status
  url TEXT NOT NULL,
  found_via TEXT NOT NULL,           -- 'home page link' or 'graveyard source'
  added_at TEXT NOT NULL,
  checked_at TEXT,                   -- last attempt (fetched or skipped)
  status TEXT,                       -- baseline | unchanged | changed | skipped_robots | skipped_needs_js | skipped_http_<n> | skipped_not_html | error
  hash TEXT,
  text_gz TEXT,
  text_chars INTEGER,
  changed_at TEXT,
  UNIQUE (domain, kind)
);
CREATE INDEX vendor_pages_due ON vendor_pages (checked_at);
CREATE TABLE vendor_page_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id INTEGER NOT NULL,
  domain TEXT NOT NULL,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  added_json TEXT NOT NULL,          -- up to 20 added lines
  removed_json TEXT NOT NULL,        -- up to 20 removed lines
  added_count INTEGER NOT NULL,
  removed_count INTEGER NOT NULL,
  meaningful INTEGER NOT NULL DEFAULT 0,
  sign_text TEXT,                    -- "Docs mention retiring on 2027-03-01"
  sign_date TEXT,
  flags TEXT,
  snippet TEXT
);
CREATE INDEX vendor_page_changes_domain ON vendor_page_changes (domain, meaningful, created_at);
CREATE TABLE vendor_robots (
  host TEXT PRIMARY KEY,
  fetched_at TEXT NOT NULL,
  status INTEGER NOT NULL,
  body TEXT NOT NULL
);
-- A meaningful change proposes a graveyard entry; a person approves it (status approved) before anything is published.
CREATE TABLE graveyard_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  url TEXT NOT NULL,
  kind TEXT NOT NULL,
  snippet TEXT NOT NULL,
  sign_text TEXT NOT NULL,
  date_mentioned TEXT,
  flags TEXT,
  change_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  UNIQUE (url, snippet)
);
