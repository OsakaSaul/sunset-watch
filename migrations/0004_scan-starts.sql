-- Row 5929: how many scans were started, per day and per page they were started from (a path such as /package/npm/request/).
-- Counts only: no address, no content, nothing about the person.
CREATE TABLE scan_starts (
  day TEXT NOT NULL,
  source TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
);
