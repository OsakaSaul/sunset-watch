-- Row 7315: a buyer who closed the window before the paid page opened has no address of it, and only its hash is kept. Signed in with
-- the paying address on the Projects page he opens his fix again: that makes one more address, here, beside the first one.
CREATE TABLE fix_links (
  token_hash TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,              -- fix_purchases.session_id
  created_at TEXT NOT NULL
);
CREATE INDEX fix_links_session ON fix_links (session_id);
