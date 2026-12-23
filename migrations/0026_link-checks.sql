-- Row 6597: broken links and images found on a scanned site and up to 3 of its own pages (src/lib/link-check.js), one row
-- per domain, reused for 24 hours. Only run for a domain scanned in the last 24 hours; nothing about the visitor is kept.
CREATE TABLE link_checks (
  domain TEXT PRIMARY KEY,
  checked_at TEXT NOT NULL,
  result_json TEXT NOT NULL
);
