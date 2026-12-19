-- Row 5886 (2026-12-19): Scriptsold website scan. One row per scanned domain, the latest result, shown at
-- scriptsold.com/site/<domain> (noindex until reviewed; removed = the owner asked us to take it down).
CREATE TABLE site_scans (
  domain TEXT PRIMARY KEY,
  scanned_at TEXT NOT NULL,
  result_json TEXT NOT NULL,
  reviewed INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0
);
-- The one-scan-a-day limit: a keyed hash of (day, network address), never the address; old days are deleted.
CREATE TABLE scan_quota (
  who TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (who, day)
);
