-- Row 6588: the shareable report card of a website scan, made only when a visitor presses "Share this report".
-- One row per domain, rewritten on each share. card_json holds only what the public card shows (date, grade, top three
-- findings, counts): never a key value, a masked key, a file name or a back-end project id. Nothing about the visitor.
-- listed = 1 only after the site's own home page links its card (the badge), which shows the owner opted in to listing.
CREATE TABLE report_cards (
  domain TEXT PRIMARY KEY,
  shared_at TEXT NOT NULL,
  scanned_at TEXT NOT NULL,
  card_json TEXT NOT NULL,
  listed INTEGER NOT NULL DEFAULT 0,
  listed_at TEXT,
  removed INTEGER NOT NULL DEFAULT 0
);
