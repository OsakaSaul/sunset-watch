-- Row 6169: plans (Free / Pro / Team) and the one-off exit-plan pack, paid through Stripe.
ALTER TABLE subscribers ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';      -- free | pro | team
ALTER TABLE subscribers ADD COLUMN plan_cycle TEXT;                         -- monthly | annual
ALTER TABLE subscribers ADD COLUMN plan_until TEXT;                         -- end of the paid period Stripe reports
ALTER TABLE subscribers ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE subscribers ADD COLUMN stripe_subscription_id TEXT;
CREATE INDEX subscribers_stripe_sub ON subscribers (stripe_subscription_id);

-- A Team owner adds up to 4 more addresses; each gets the Team limits while the owner's plan is active.
CREATE TABLE team_members (
  owner_id INTEGER NOT NULL,
  email TEXT NOT NULL,                   -- lower case
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, email)
);
CREATE INDEX team_members_email ON team_members (email);

-- One paid exit-plan pack for one company. The download address carries a random token; only its SHA-256 is kept.
CREATE TABLE pack_purchases (
  session_id TEXT PRIMARY KEY,           -- Stripe Checkout Session id
  domain TEXT NOT NULL,
  email TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  paid_at TEXT,
  created_at TEXT NOT NULL
);

-- Stripe events already handled (Stripe can send one twice).
CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  created_at TEXT NOT NULL
);
