-- Row 6047: Vendor health. The vendor's domain registration end (from its public registration record, read with each weekly
-- lookup) counts as one more warning sign when it falls within 30 days. tier = the tier at the last lookup, so a move into
-- "at risk" can be told apart from staying there (one email per move). vendor_risk_calls.source tells the weekly job's
-- lookups from the MCP tool's (which has its own daily cap).
ALTER TABLE vendor_risk ADD COLUMN domain_expires TEXT;
ALTER TABLE vendor_risk ADD COLUMN tier TEXT;
ALTER TABLE vendor_risk_calls ADD COLUMN source TEXT NOT NULL DEFAULT 'job';
