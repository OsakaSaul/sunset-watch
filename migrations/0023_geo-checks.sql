-- Row 6460: AI-search readiness results for the site scan (src/lib/geo-check.js), one row per domain, reused for 24 hours.
-- Only run for a domain that had a site scan in the last 24 hours (no extra free scan); nothing about the visitor is kept.
CREATE TABLE geo_checks (
  domain TEXT PRIMARY KEY,
  checked_at TEXT NOT NULL,
  result_json TEXT NOT NULL
);
