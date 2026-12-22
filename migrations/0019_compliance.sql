-- Row 6227: compliance paperwork. The fields only the company knows (its LEI, contracts, functions, product support
-- period...), saved per project as JSON and reused for the next project, and one record per project and quarter of the
-- exit-plan pack it downloaded (its hash, the previous quarter's hash, and a small snapshot to say what changed).
-- (Another open branch may also add a 0019: whichever lands second takes the next number.)
CREATE TABLE compliance_fields (
  project_id INTEGER PRIMARY KEY,
  subscriber_id INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX compliance_fields_subscriber ON compliance_fields (subscriber_id, updated_at);

CREATE TABLE compliance_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  quarter TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  pack_hash TEXT NOT NULL,
  previous_pack TEXT,
  snapshot_json TEXT NOT NULL,
  UNIQUE (project_id, quarter)
);
