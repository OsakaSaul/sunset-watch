-- Row 5930 (2026-12-19): vendor-death early warning for watched Scriptsold projects. One row per vendor domain, shared by every
-- project that uses it, so a vendor is checked at most once a week whatever the number of projects. vendor_risk_calls logs
-- every FoxAPIs call (our own internal account, never a customer's credits) for the weekly cap and the cost record.
CREATE TABLE vendor_risk (
  domain TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  warning_signs INTEGER,            -- null when none of the checks could be run
  checks_run INTEGER,
  summary TEXT,
  signals_json TEXT NOT NULL DEFAULT '[]',  -- [{ kind, date, url, text }] as FoxAPIs returned them
  checked_at TEXT NOT NULL,
  error TEXT
);
CREATE TABLE vendor_risk_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  http INTEGER,
  credits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX vendor_risk_calls_time ON vendor_risk_calls (created_at);
