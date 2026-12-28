-- Row 7292: one payment for the whole change in one project (first: the end of Google's Custom Search). The address of the
-- paid page carries a random token; only its SHA-256 is kept. pro_until: a year of Pro for the account with this email.
CREATE TABLE fix_purchases (
  session_id TEXT PRIMARY KEY,           -- Stripe Checkout Session id
  api_id TEXT NOT NULL,                  -- the ended service, as in the registry
  target TEXT,                           -- a public repository, if one was given
  way TEXT NOT NULL,                     -- the replacement chosen before paying; can be changed afterwards
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT,                            -- lower case, from the payment
  paid_at TEXT,
  pro_until TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX fix_purchases_email ON fix_purchases (email);
