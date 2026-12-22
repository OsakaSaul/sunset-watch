-- Row 6222: the dated evidence archive (src/lib/vendor-archive.js). Every weekly reading of a vendor page is one record,
-- hash-chained per vendor; the text is kept only when it changed. Classified changes are events with a confidence;
-- low ones are kept and never shown.
ALTER TABLE vendor_sites ADD COLUMN listed INTEGER NOT NULL DEFAULT 0;   -- 1 = on the archive list (read every week whatever the projects use)
CREATE INDEX vendor_sites_todo ON vendor_sites (discovered_at, listed, seen_at);
CREATE TABLE vendor_archive (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  kind TEXT NOT NULL,                -- pricing | terms | changelog | docs | status
  url TEXT NOT NULL,
  read_at TEXT NOT NULL,             -- ISO time of the reading
  status TEXT NOT NULL,              -- baseline | unchanged | changed | skipped_<why>
  sha256 TEXT,                       -- of the normalised text (NULL when skipped)
  chars INTEGER,                     -- length of the normalised text
  store TEXT NOT NULL DEFAULT 'none',-- full | diff | none: what text_gz holds
  text_gz TEXT,                      -- gzip+base64: the whole text (full) or {added, removed} JSON (diff)
  prev_chain TEXT NOT NULL,          -- the chain hash of this vendor's previous record ('genesis' for the first)
  chain TEXT NOT NULL                -- SHA-256 of prev_chain, domain, kind, url, read_at, status, sha256 (one per line)
);
CREATE INDEX vendor_archive_domain ON vendor_archive (domain, id);
CREATE TABLE vendor_archive_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  archive_id INTEGER NOT NULL,       -- the reading that showed it
  type TEXT NOT NULL,                -- price_up | price_down | free_plan_cut | plan_removed | retiring | terms_changed | changelog_silent_60 | changelog_silent_120
  confidence TEXT NOT NULL,          -- high | medium | low
  shown INTEGER NOT NULL,            -- 1 = high or medium (pages, API, MCP); 0 = low, kept only
  event_date TEXT,                   -- a date the change names (a retirement date, the terms' effective date, a changelog's newest date)
  ukey TEXT NOT NULL,                -- the same change is recorded once per vendor
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (domain, ukey)
);
CREATE INDEX vendor_archive_events_domain ON vendor_archive_events (domain, shown, created_at);
CREATE UNIQUE INDEX vendor_archive_chain ON vendor_archive (domain, prev_chain);   -- one record after each record: the chain cannot fork
-- the vendors read before row 6222 look at their home page once more, for the terms page (their other pages stay)
UPDATE vendor_sites SET discovered_at = NULL, discover_status = NULL;
