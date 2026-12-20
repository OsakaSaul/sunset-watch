-- Row 6006: one HTTPS webhook per account (a Slack incoming webhook is one too). Every alert email that SES accepted is
-- also POSTed there. The address can hold a secret path (Slack's does), so it is shown only to its signed-in owner and
-- never copied into the outbox. After 5 failed POSTs in a row it is paused and the owner gets an email.
CREATE TABLE webhooks (
  subscriber_id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  created_at TEXT NOT NULL,             -- also part of the signing secret, so saving the address again makes a new one
  failures INTEGER NOT NULL DEFAULT 0,  -- failed POSTs in a row
  paused_at TEXT,                       -- set after 5 in a row; saving the address again resumes it
  last_at TEXT,
  last_status INTEGER,                  -- the HTTP status of the last POST, null when it never answered
  last_error TEXT,                      -- a short fixed description, never the answer's body
  last_test_at TEXT
);
