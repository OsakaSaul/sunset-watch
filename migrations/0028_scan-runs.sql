-- Row 6846: page opens, and scans by kind and outcome, per day and page. Counts and seconds only: never the code, the
-- address, a name or anything about the person.
--   kind: page (an open of the page), code, repository, website, example
--   step: opened (kind page only), started, finished, failed; seconds is the sum for finished and failed
CREATE TABLE scan_runs (
  day TEXT NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  step TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source, kind, step)
);
