-- Row 6194: the Doomsday site audit (src/lib/site-audit.js): neglect signs and the tool stack of a company's website,
-- read once a week per company when its dossier is checked, shown on /doomsday/<domain> and put in the exit-plan pack.
CREATE TABLE doomsday_audit (
  domain TEXT PRIMARY KEY,
  checked_at TEXT NOT NULL,
  result_json TEXT NOT NULL          -- { neglect: [...], libraries: [...], tools: [...], unread: [...] }
);
