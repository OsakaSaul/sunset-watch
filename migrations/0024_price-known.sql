-- Row 6569: the known-changes test of the price history, run by the Worker one archive request at a time
-- (src/jobs/price-history-known.js). Rows are keyed by run (PRICE_HISTORY_KNOWN_RUN) so a later run keeps the earlier one.
CREATE TABLE price_known_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run INTEGER NOT NULL,
  case_i INTEGER NOT NULL,           -- the change's place in KNOWN (src/lib/price-history-known.js)
  kind TEXT NOT NULL,                -- cdx | copy
  side TEXT NOT NULL,                -- before | after
  url TEXT NOT NULL,
  status INTEGER NOT NULL,           -- HTTP status, 0 for no answer
  wait_s INTEGER,                    -- on a 429: the wait before the next request, in seconds
  at TEXT NOT NULL
);
CREATE INDEX price_known_requests_run ON price_known_requests (run, id);
CREATE TABLE price_known_copies (
  run INTEGER NOT NULL,
  case_i INTEGER NOT NULL,
  side TEXT NOT NULL,
  ts TEXT NOT NULL,                  -- the archive capture time, YYYYMMDDhhmmss
  status INTEGER NOT NULL,
  chars INTEGER,                     -- length of the normalised text (NULL when unreadable)
  text_gz TEXT,                      -- gzip+base64 of the normalised text
  at TEXT NOT NULL,
  PRIMARY KEY (run, case_i, side, ts)
);
CREATE TABLE price_known_results (
  run INTEGER NOT NULL,
  case_i INTEGER NOT NULL,
  name TEXT NOT NULL,
  result TEXT NOT NULL,              -- hit | miss | not readable
  types_json TEXT NOT NULL,          -- the change types priceHistory found
  detail_json TEXT NOT NULL,         -- copies, notes, changes, review, pending
  at TEXT NOT NULL,
  PRIMARY KEY (run, case_i)
);
