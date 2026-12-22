-- Row 6225: vendors post their own shutdown and change notices, proven by their domain.
-- All times are UTC ISO 8601 text written by the code.

-- A signed-in person's claim to speak for a domain, and its proof (a DNS TXT record or a file on the site).
CREATE TABLE vendor_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL,
  domain TEXT NOT NULL,                 -- the registrable domain, lower case, e.g. example.com
  proof_value TEXT NOT NULL,            -- the random value the vendor puts in the TXT record or the file (public, not a secret)
  status TEXT NOT NULL,                 -- pending | verified | revoked
  method TEXT,                          -- dns | file, once verified
  created_at TEXT NOT NULL,
  verified_at TEXT,
  last_try_at TEXT,
  lookalike_of TEXT,                    -- a listed vendor domain this one resembles: every notice then waits for a person
  UNIQUE (subscriber_id, domain)
);
CREATE INDEX vendor_claims_domain ON vendor_claims (domain, status);

-- A notice the vendor posted. The JSON form (open format, docs at /notices/format) is stored with its hash.
CREATE TABLE vendor_notices (
  id TEXT PRIMARY KEY,                  -- <domain-slug>-<notice-slug>, also the services row id when it has its own
  domain TEXT NOT NULL,
  claim_id INTEGER NOT NULL,
  service_id TEXT NOT NULL,             -- the services row whose watchers are told (a listed API, or this notice's own row)
  json TEXT NOT NULL,                   -- canonical JSON of the notice
  hash TEXT NOT NULL,                   -- sha256 of that JSON
  status TEXT NOT NULL,                 -- pending_review | approved | published | held | withdrawn
  reports INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  published_at TEXT,
  held_at TEXT
);
CREATE INDEX vendor_notices_status ON vendor_notices (status, created_at);
CREATE INDEX vendor_notices_domain ON vendor_notices (domain, status);

-- Who a published notice reached, kept only to count how many have since moved: a watcher who stopped watching that
-- service, or a project whose latest check no longer finds it. The vendor sees counts, never these rows.
CREATE TABLE vendor_notice_reach (
  notice_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- watcher | project
  ref_id INTEGER NOT NULL,              -- subscribers.id or projects.id
  PRIMARY KEY (notice_id, kind, ref_id)
);

-- One report per network address per notice: a keyed one-way hash, never the address.
CREATE TABLE vendor_notice_reports (
  notice_id TEXT NOT NULL,
  reporter_hmac TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (notice_id, reporter_hmac)
);

-- What the standards say for the APIs we watch: Sunset (RFC 8594) and Deprecation (RFC 9745) response headers, and
-- operations marked deprecated in a vendor's public OpenAPI file. Read weekly; a person checks before anything changes.
CREATE TABLE standards_signals (
  service_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- sunset | deprecation | openapi_deprecated
  detail TEXT NOT NULL,                 -- the header text, or the method and path marked deprecated
  date TEXT,                            -- the date the signal names, if any
  url TEXT NOT NULL,                    -- where it was read
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  told_at TEXT,                         -- when it went into the maintainer's list
  PRIMARY KEY (service_id, kind, detail)
);
