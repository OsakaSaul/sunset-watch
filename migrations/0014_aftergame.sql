-- Row 6095: Aftergame (scriptsold.com/aftergame). One row per online game or world with a confirmed or announced shutdown.
-- data/aftergame.json is the source of truth; migrations/0015_aftergame-seed.sql loads it (scripts/aftergame/seed-sql.mjs).
-- A watched game is a project of kind 'game' (target = the slug, or "<publisher domain>~<name slug>" for a game we do not
-- list); its daily check reads this table and the weekly publisher page watch (vendor_pages).
CREATE TABLE aftergame_games (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL,                 -- shut_down | announced | ending_this_year
  shutdown_date TEXT NOT NULL,          -- YYYY-MM-DD, YYYY-MM or YYYY (see shutdown_precision)
  shutdown_precision TEXT NOT NULL,     -- day | month | year
  shutdown_source TEXT NOT NULL,
  confirmed_by TEXT NOT NULL,           -- cited_page | knowledge_base | year_category
  publisher TEXT,
  publisher_domain TEXT,
  official_site TEXT,
  last_snapshot_url TEXT,
  last_snapshot_date TEXT,
  fan_servers_source TEXT,
  preservation_source TEXT,
  reference_url TEXT NOT NULL,
  has_page INTEGER NOT NULL DEFAULT 0,
  data_built_on TEXT NOT NULL
);
CREATE INDEX aftergame_games_status ON aftergame_games (status, shutdown_date);
