-- Row 7189: what the daily and monthly checks want a person to look at. It used to be the "Needs a look" email to our own
-- mailbox; now each line is kept here once and read once a week with scripts/look-notes.mjs. A line seen again counts up,
-- and opens again if it had been dealt with.
CREATE TABLE look_notes (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  line TEXT NOT NULL UNIQUE,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  times INTEGER NOT NULL DEFAULT 1,
  done_at TEXT
);
