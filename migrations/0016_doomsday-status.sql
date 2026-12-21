-- Row 6135: the Doomsday Check reads each company's public status page (the standard incidents feed at
-- <status host>/api/v2/incidents.json, free, no key) once a day, and shows what it found: how many incidents in the last
-- 30 days, how many of them major or critical, and the newest ones with their links. src/lib/doomsday-findings.js,
-- src/jobs/doomsday-status.js.
CREATE TABLE doomsday_status (
  domain TEXT PRIMARY KEY,
  host TEXT,                         -- the status host that answered (NULL = none of the usual ones answered)
  page_url TEXT,                     -- https://<host>/ (the page people open)
  incidents_30d INTEGER,             -- NULL when no feed answered
  major_30d INTEGER,                 -- impact major or critical
  capped INTEGER NOT NULL DEFAULT 0, -- 1 when the feed's whole list (it returns the newest 50) is inside the 30 days
  items_json TEXT NOT NULL DEFAULT '[]',  -- the newest 3: [{ name, date, impact, url }]
  checked_at TEXT NOT NULL
);
CREATE INDEX doomsday_status_checked ON doomsday_status (checked_at);
