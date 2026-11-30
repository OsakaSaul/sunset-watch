# Design: Sunset Watch by Scriptsold

Stage 2 of 3 (requirements, then design, then tasks). Written 2026-11-30. Requirements: requirements.md (approved 2026-11-30, commit 168bf8b). Not approved yet: the decisions DD1 to DD10 in the last section need your answer before the tasks are written.

## What the design rests on (facts and where they come from)

Everything from the requirements' "facts" section still holds. New in this stage, all read on 2026-11-30:

- **Workers with static assets can do what Pages cannot.** Cloudflare's migration guide lists Cron Triggers among the features Workers has and Pages does not (developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages). The same page says static asset requests on Workers are free, and that with a Worker script present the default is to look for a matching asset first, then call the Worker's `fetch()`. `assets.run_worker_first` can be an array of route patterns, so the Worker runs first only for those paths. `assets.not_found_handling = "404-page"` serves the nearest 404.html.
- **CPU time on the free plan is 10 ms for an HTTP request and 10 ms for a Cron Trigger** (workers/platform/limits, "CPU time"). Waiting on the network or D1 does not count. Each invocation also has 50 subrequests, and a `db.batch()` counts as one D1 query.
- **Cron count in the account.** Wrangler (4.169.1) has no command that lists cron expressions or lists all Workers, and the only other route is the stored login token, which was not used. What could be read without it: of the 10 distinct Worker names found in local wrangler files, 8 are deployed and exactly 1 has a scheduled handler, `geo-study-heartbeat` (`wrangler versions view`). Its local config lists 2 cron expressions. So at least 2 of the account's 5 Cron Triggers are probably in use, leaving 3 or fewer; this design uses 1. Workers deployed from folders I did not scan could use more. The dashboard (Workers & Pages, a Worker's Settings, Triggers) is the only complete count; please glance at it before the first deploy.
- **SES v2 SendEmail** (docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html): `POST /v2/email/outbound-emails`, JSON body, `Content.Simple` has `Subject`, `Body.Html`, `Body.Text` and a `Headers` array of name/value pairs; `FromEmailAddress`, `ReplyToAddresses`, `ConfigurationSetName`, `Destination.ToAddresses`; the answer is `{ "MessageId": "..." }`. The page does not say whether `List-Unsubscribe` is accepted in `Headers`. That is checked on the first real send (DD10), with a raw-MIME fallback ready to write.
- **SES account-level suppression** (docs.aws.amazon.com/ses/latest/dg/sending-email-suppression-list.html): accounts that started after 2019-11-25 suppress hard bounces and complaints by default. SES accepts a message to a suppressed address and does not send it, and still counts it toward the daily quota. Only hard bounces are added. Gmail does not report complaints to SES. So SES alone keeps the sender's reputation clean but does not tell the Worker an address is dead.
- **Node 22.22.3** is installed at C:\Users\ritekit\nodejs22 and `node:sqlite` works there (an in-memory insert and select ran). The default `node` on PATH is 20.11.1 and has no `node:sqlite`. Tests therefore run under Node 22, as the deploy script already does for Wrangler.
- **Git and GitHub.** The new repository's local identity is set to OsakaSaul <OsakaSaul@users.noreply.github.com>, copied from scriptsold's local config (the machine's global identity is a bot account). The private repository https://github.com/OsakaSaul/sunset-watch exists and `main` is pushed (168bf8b).
- **detect.js** (scriptsold/src/detect.js, 1 exported function `detect(code, registry)`) has no imports, so it can be copied alone.

## Architecture

One Worker, `sunset-watch`, with static assets, one D1 database, one Cron Trigger and no other Cloudflare product.

```
visitor ──► Cloudflare ──► static assets (free, served first): HTML, CSS, JS, service pages, 404.html
                       └─► Worker (only for /api/*, /u/*, /ses/*, and anything that matches no asset)
                              ├─ D1 (binding DB)
                              ├─ SES HTTPS API (us-east-2), signed in the Worker
                              └─ source pages (monthly re-check only)
cron */5 * * * * ──► Worker scheduled(): one tick = drain outbox + at most one other job
```

Why not Pages: Pages Functions have no scheduled handler, and the project needs a cron for the outbox, reminders, clean-up and the monthly re-check. A Worker with assets gives one deployment, one config file, one place for the cron, and the same free static hosting. This changes one word in requirement 13.1 ("Pages project") and is DD1.

`wrangler.toml` (shape, values are real except where marked):
- `name = "sunset-watch"`, `main = "src/worker.js"`, `compatibility_date` set at the first deploy.
- `[assets] directory = "public"`, `binding = "ASSETS"`, `not_found_handling = "404-page"`, `run_worker_first = ["/api/*", "/u/*", "/ses/*"]`.
- `[[d1_databases]] binding = "DB"`, `database_name = "sunset-watch"`, `database_id` filled in after the database is created (a step for the first deploy, done when you ask).
- `[triggers] crons = ["*/5 * * * *"]`.
- `[vars]`: `PUBLIC_ORIGIN = "https://watch.scriptsold.com"`, `SES_REGION = "us-east-2"`, `MAIL_FROM = "Sunset Watch <hello@scriptsold.com>"`, `MAINTAINER_EMAIL = "hello@scriptsold.com"`, `DAILY_SEND_CAP`, `SES_CONFIG_SET` (empty until DD3 is set up), `SNS_TOPIC_ARN` (same).
- No `routes` and no custom domain in the file. Attaching watch.scriptsold.com changes DNS, and that stays your step (requirement 13.4), as it was for scriptsold.com. Until you attach it, the Worker answers at its workers.dev address (shown after the first deploy), which is enough for every check except real email links (DD9).
- Secrets, set with `wrangler secret put` and never in a file: `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY` (yours), and `APP_SECRET` (random, for DD8; I can generate and set it without ever printing it, if you agree).

Static pages are free and do not use the 100,000 daily Worker requests. Only API calls, unsubscribe links and cron ticks do.

## Data model (D1)

Migration files `migrations/0001_init.sql` and later, applied with `wrangler d1 migrations apply`, and by the test helper with the same files. All times are UTC, ISO 8601 text. Timestamps are written by the Worker from `Date.now()`, never by SQL defaults, so tests control the clock.

| Table | Columns (key ones) | Purpose |
|---|---|---|
| `services` | `id` PK, `name`, `status`, `date`, `summary`, `source_url`, `source_read_on`, `quote`, `replacement_state` (`none`, `mapped`, `unverified`), `replacement_url`, `replacement_note`, `unverified_note`, `has_page`, `registry_rev`, `updated_at` | A mirror of data/registry.json, used for queries. The JSON file stays the source of truth. |
| `service_events` | `id` PK, `service_id`, `kind` (`new`, `update`, `source_moved`, `reminder`), `old_json`, `new_json`, `new_hash`, `created_at`, UNIQUE(`service_id`, `kind`, `new_hash`) | One row per change. The unique key makes sync and reminders idempotent (4.4). |
| `subscribers` | `id` PK, `email` UNIQUE (lower case), `status` (`pending`, `confirmed`, `unsubscribed`, `bounced`, `complained`), `unsub_hash`, `created_at`, `confirmed_at`, `unsubscribed_at`, `prev_status`, `pending_until` | The address and its consent record. |
| `watches` | `subscriber_id`, `service_id`, `created_at`, PK(both) | The watch list. Active only while the subscriber is `confirmed`. |
| `tokens` | `hash` PK, `subscriber_id`, `purpose` (`confirm`, `signin`), `expires_at`, `used_at` | Random 32-byte tokens, stored only as SHA-256 hashes (3.4). |
| `sessions` | `hash` PK, `subscriber_id`, `expires_at` | Session cookie values, hashed. |
| `delivered_events` | `subscriber_id`, `event_id`, `outbox_id`, PK(`subscriber_id`, `event_id`) | At most one delivery per subscriber per event (4.4). |
| `outbox` | `id` PK, `subscriber_id` (nullable), `to_email`, `kind` (`confirm`, `signin`, `alert`, `maintainer`), `payload_json`, `status` (`queued`, `sending`, `accepted`, `failed`, `cancelled`), `attempts`, `next_attempt_at`, `ses_message_id`, `error_class`, `error_text`, `created_at`, `sent_at` | Every email, rendered at send time from the payload. "accepted" means SES accepted it, not that it was delivered. |
| `suppressions` | `email_hmac` PK, `reason` (`unsubscribe`, `bounce`, `complaint`), `created_at` | A keyed hash of the address (HMAC-SHA-256 with `APP_SECRET`), so a deleted account stays suppressed without keeping the address (6.3, 3.5). |
| `source_checks` | `service_id`, `run_id`, `checked_at`, `http_status`, `final_url`, `text_hash`, `quote_found`, `result`, `note` | Re-check history. |
| `jobs` | `name` PK, `state_json`, `next_due_at`, `lease_until`, `last_run_at`, `last_error` | One row per cron job: when it is due, a lease so ticks never overlap, and what went wrong last time. |
| `service_requests` | `id` PK, `name`, `url`, `created_at` | The "request a service" form (D10a). No email. |

Indexes: `outbox(status, next_attempt_at)`, `watches(service_id)`, `service_events(created_at)`, `subscribers(status, pending_until)`, `tokens(expires_at)`. D1's free quotas count rows scanned, so every job query is written to use one.

Rate limiting stores nothing about visitors. Per-address limits count rows already in `outbox` (3 confirmation or sign-in emails per address per 24 hours). The per-network-address limit (10 an hour) is a token bucket in the isolate's memory, keyed by a hash of the address that is never written down: it is per Worker instance, so it is best-effort, as the Resurrect compat route's limiter is. What actually bounds the damage from a flood is the global daily send cap and the fact that a rejected request writes nothing to D1.

## The registry

`data/registry.json` is a copy of scriptsold/data/registry.json taken at scriptsold commit 744da3d on 2026-11-30, with one added top-level key `copied: { from: "scriptsold@744da3d", on: "2026-11-30", baseline_ids: [...22 ids...] }`. The file is then edited only here.

Added entry fields (all optional for the baseline, see below): `quote`, `replacement_url`, `replacement_note`, `packages: { npm: [...], pypi: [...] }`, `history: [ { on, status, date, source_url, read_on, quote } ]`.

- **Baseline entries have no quote.** A test requires a `quote` for every entry whose id is not in `baseline_ids` (7.2, D4). The baseline pages and alerts say "no quote recorded".
- **Replacement state is derived, not stored.** `replacementState(entry)`: `unverified` if every mapped endpoint carries `mapping.verification`; `mapped` if some mapped endpoint does not; `none` otherwise. An entry in `baseline_ids` has a page at https://scriptsold.com/dead/<id>/ (22 of 22, checked live on 2026-11-30). Any other entry has a replacement block only when `replacement_url` is set (8.4).
- **`packages`** is how package.json and requirements.txt are matched (requirement 2.3). The SDK patterns in the registry are import-statement regexes, not package names, so a name list is needed. A test requires every package name to be one a pattern of the same entry actually spells (for example `from\s+proxycurl` spells `proxycurl`), so no name is invented. Today that gives 2 entries: Proxycurl and Clearbit Enrichment, with `npm: ["proxycurl"]`, `pypi: ["proxycurl"]` and the same for `clearbit`. The page says that a package with a different name from its module is not recognised, and that only these 2 entries can be found in a dependency file.
- **Integrity tests** (7.3): required fields; `https` source; real calendar dates; status and date agree (ended and scheduled have a date, moved has none); a `scheduled` date in the past is a warning in the re-check digest, never an automatic change to ended (7.4); unique ids; every `packages` name is spelled by a pattern; every non-baseline entry has a quote; `quote` appears in the summary or source (checked by the CLI against the fetched page, not by the tests, which stay offline).

### Sync and change events

The Worker bundles `data/registry.json` and a content hash `registry_rev`. When `jobs.sync.state.rev` differs from the bundled rev, the next tick runs sync, in chunks of 10 services per tick so it stays inside 10 ms of CPU:

1. Read all `services` rows (1 query).
2. For each registry entry, compare with its row: new id gives a `new` event; a different status or date gives an `update` event holding the old and new state; a different source url with the same status and date gives `source_moved`; otherwise nothing.
3. `INSERT OR IGNORE` the events and `INSERT ... ON CONFLICT DO UPDATE` the service, in one `db.batch()`.
4. The very first sync creates the 22 services and no events (the baseline), so launching never emails anyone about the starting data.

An event's `new_hash` is the SHA-256 of the canonical new state, so running sync twice, or from two ticks, creates each event once.

## Alerts and reminders

- **Reminders** (daily job, 01:00 UTC): for each service with status scheduled and a date in the future, and each N in 30 and 7: if the days left are N or fewer, and more than 0, insert a `reminder` event with `new_json = {days: N, date}`. The unique key stops repeats, a changed date makes a new key (so the new date gets its own reminders), and a date that has passed produces nothing (4.6). Days left are whole calendar days counted in UTC.
- **Alerts** (daily job, 01:05 UTC, DD2): for every confirmed, unsuppressed subscriber, collect the events on services they watch that they have not been sent and that were created after they started watching the service. If there are any, insert one `outbox` row of kind `alert` with the event ids, and one `delivered_events` row per event, in one `db.batch()`; a primary-key conflict means it was already sent, and that event is skipped (4.4). Several events for one subscriber on one day are therefore one email (4.5). Subscribers are processed in pages of 20 per tick.
- **Nothing is sent for a service a subscriber watched after the event**, and there is no catch-up email at sign-up: the confirmation email and the manage page show the current status and date of each watched service, with the source link (1.5).

### What an alert contains (4.3, 5)

Rendered at send time by `src/emails/alert.js` from the service row and the event, never from free text. For each service: name; "what changed" built from old and new values ("end date announced: 2027-01-01", "end date moved from 2027-01-01 to 2027-03-01", "status moved to ended"); status word and date; the source link and `source_read_on` ("notice read 2026-11-30"); the quote, or "no quote recorded" for baseline entries; days left when the date is in the future; then the replacement block:
- `mapped` and a page: "FoxAPIs has a matching endpoint", the link to https://scriptsold.com/dead/<id>/ and the link to https://foxapis.com/signup?from=scriptsold.
- `unverified`: "A FoxAPIs replacement is listed but not confirmed" with the page's own note and the page link. It never says "working".
- `none`: "No FoxAPIs equivalent is known." and no FoxAPIs link.
No endpoint path, price or speed claim appears (5.4). The footer: why you got this, one unsubscribe link, a stop-watching link for each service, the privacy link, the disclaimer, and the postal address from requirement 11.4.

## Accounts and tokens

- **Subscribe** (`POST /api/subscribe`, JSON `{ email, services }`): same-origin check, body at most 10 KB, email lower-cased and checked (length, one `@`, no control characters), service ids checked against the registry. The answer is always the same sentence ("If that address can receive email, we are sending a link"), so the form does not reveal who is subscribed, and it says "sending", never "sent" (10.5). Cases: suppressed address (nothing sent, same answer); confirmed subscriber (a sign-in email instead of a confirmation, list untouched, 3.6); otherwise a `pending` subscriber with `pending_until` 7 days ahead, its pending watches replaced, a confirm token valid 48 hours, and an `outbox` row. The confirm and sign-in emails are tried once straight away through `ctx.waitUntil`; the outbox row is the record, and the cron retries.
- **Confirm and sign-in links use the URL fragment**: `https://watch.scriptsold.com/confirm#<token>`. The static page reads the fragment in the browser and shows one button; the button sends `POST /api/confirm` with the token. A fragment is never sent to a server, and nothing consumes the token until a person presses the button, so a mail scanner that fetches the link cannot use up or trigger it (DD5). A token that works is marked used in the same statement that reads it.
- **Sign-in** (`POST /api/signin`): same neutral answer, a 15-minute single-use token, same button page at `/signin#<token>`. `POST /api/session` consumes it and sets `__Host-sw=<random>; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000` (30 days). Only the SHA-256 of the cookie value is stored.
- **Manage** (`GET /api/me`, `POST /api/watch`, `DELETE /api/me`): need the cookie. Every `POST` and `DELETE` also needs an `Origin` header equal to `PUBLIC_ORIGIN` and `Content-Type: application/json`; with `SameSite=Lax` that is the whole CSRF defence. Deleting an account removes the subscriber, watches, tokens, sessions, outbox rows and delivered-event rows in one batch; an address that had unsubscribed keeps only its suppression hash.
- **Unsubscribe** (`GET` or `POST /u/<token>`, DD5, D5): the token is a random value made at subscription and stored only as a hash in `subscribers.unsub_hash`; it is the same in every email to that person and does not expire, because an old email must still work. The first request sets the subscriber to `unsubscribed` (remembering `prev_status`), writes the suppression row, cancels queued outbox rows for them, and answers with a page that says what happened and shows one Undo button. Undo (`POST /u/<token>/undo`) restores `prev_status` only within 24 hours (DD4); after that the page says to subscribe again, which needs a new double opt-in (6.3). `POST` with `List-Unsubscribe=One-Click` (RFC 8058) does the same without a page. `/u/<token>/<service>` removes one service (6.4). Two risks, stated: a link scanner can unsubscribe someone by opening the link, and anyone holding an old email can unsubscribe that person. Undo and re-subscribing are the repair.
- **Tokens** are 32 random bytes (`crypto.getRandomValues`), base64url, compared by hashing. No token, cookie, address or request header is ever logged (10.2, 11.1); `console` use is limited to fixed event names and counts, and a test spies on it.

## Email through SES (requirement 10)

`src/lib/sigv4.js` signs with WebCrypto only (SHA-256 and HMAC-SHA-256), no dependency. `src/lib/ses.js` sends:

- `POST https://email.us-east-2.amazonaws.com/v2/email/outbound-emails`, service `ses`, region `us-east-2`, signed headers `content-type`, `host`, `x-amz-date`. Body: `FromEmailAddress` = `MAIL_FROM`, `ReplyToAddresses` = [hello@scriptsold.com], `Destination.ToAddresses`, `Content.Simple` with `Subject`, `Body.Text`, `Body.Html` and `Headers` (`List-Unsubscribe: <https://watch.scriptsold.com/u/TOKEN>, <mailto:hello@scriptsold.com?subject=unsubscribe>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, on every email except the confirmation and sign-in emails, which carry a "this was not me" link instead, 6.1), and `ConfigurationSetName` when `SES_CONFIG_SET` is set.
- Open and click tracking are off by default in SES and the design adds none (4.8). The HTML has no remote images (10.7).
- The custom MAIL FROM (bounce.scriptsold.com) and DKIM are properties of the SES identity, not of the API call, so the Worker does nothing for them.
- **Errors**: HTTP 400 `MessageRejected` with "not verified" (the sandbox) is permanent and the row becomes `failed` with `error_class = "sandbox"`; other 4xx are permanent; 429, `ThrottlingException`, 5xx and network errors are retried after 5 minutes, 30 minutes, 3 hours, 24 hours and 24 hours, then `failed`. The error text stored is the AWS error name and message only; request headers and the signature are never stored or logged.
- **Drain** (every tick, first): take at most 4 rows (confirm and sign-in before maintainer before alert), mark `sending` with a short lease, send, mark `accepted` or `failed`. Per tick: about 4 sends × (1 SES call + 1 D1 update) + 3 selects, about 11 subrequests, far under 50. 4 per tick and 288 ticks give 1,152 a day, well above the cap. The 10 ms CPU limit is the tighter one: signing and rendering an email should cost well under 2 ms, and 4 per tick leaves margin, but this is an estimate, not a measurement; CPU time per tick is read from `wrangler tail` during the first live run and the batch size is a constant (`DRAIN_BATCH`) that can be lowered.
- **Daily cap** (10.4, DD6): `DAILY_SEND_CAP` (default 150). It counts `accepted` rows in the last 24 hours. Alerts and reminders may use up to cap minus 30; the last 30 are kept for confirmation, sign-in and maintainer mail. When the cap stops a send, the rows stay queued and the maintainer gets one email that day.
- **Bounces and complaints** (10.6, DD3): `POST /ses/events`, for SNS notifications from a SES configuration set. The handler checks the SNS signature before it believes anything: the `SigningCertURL` must be https on a `sns.<region>.amazonaws.com` host, the certificate is fetched (1 subrequest) and its public key read from the DER with a small parser (skip the version, serial, signature algorithm, issuer, validity and subject elements to reach the SubjectPublicKeyInfo) and imported with WebCrypto as RSASSA-PKCS1-v1_5 (SHA-1 for signature version 1, SHA-256 for version 2); the string to sign is built from the message fields in the documented order; and `TopicArn` must equal `SNS_TOPIC_ARN`. A `SubscriptionConfirmation` is answered by fetching its `SubscribeURL`, only if it is on an `amazonaws.com` SNS host. A Permanent bounce or a complaint sets the subscriber to `bounced` or `complained`, writes the suppression row and cancels queued mail. Until you set the AWS side up, SES's own account-level suppression protects the sender's reputation, and the Worker keeps sending to a dead address once a day at worst; the maintainer digest says the webhook is not configured.

Suggested IAM policy for the dedicated credential (for you to review and create; I cannot see or change AWS): `ses:SendEmail` and `ses:SendRawEmail` only, `Resource` = the scriptsold.com identity ARN (and the configuration set ARN if used), with the condition `ses:FromAddress` equal to `hello@scriptsold.com`. The account number is yours to fill in. The AWS-side setup for DD3 (an SNS topic, a configuration set with a bounce and complaint event destination, an HTTPS subscription to https://watch.scriptsold.com/ses/events) needs permissions the send-only credential does not have; it is done with your own AWS login.

## The cron (one trigger, `*/5 * * * *`)

`scheduled()` runs one tick, in this order, each step in its own try/catch so a failure in one never blocks the others, and records `last_error` in `jobs`:
1. **outbox drain**, always.
2. **One more job**, the one with the earliest `next_due_at` that is due and whose lease is free (a lease is taken and checked in one `UPDATE ... WHERE lease_until < now`). At most one, so a tick stays inside 10 ms of CPU and the subrequest budget.

Jobs (`next_due_at` is computed from a UTC schedule, and a missed run is caught up on the next tick):

| Job | When | What it does | Per-tick cost |
|---|---|---|---|
| `sync` | whenever `registry_rev` differs | Registry to `services` and events | 10 services, 2 queries |
| `reminders` | daily 01:00 | New reminder events | 1 read, 1 batch |
| `alerts` | daily 01:05 | Event to outbox rows | 20 subscribers, 3 queries |
| `cleanup` | daily 01:15 | Delete expired tokens and sessions, unconfirmed subscribers older than 7 days (11.2), sent outbox rows' bodies are not stored so nothing else to trim | 3 deletes |
| `daily_check` | daily 01:20 | Maintainer mail if: the cap was reached, rows are `failed`, a scheduled date has passed, a source has not been checked for 45 days, or a re-check run did not finish within 3 days (9.5, 9.6) | 4 reads, 1 insert |
| `recheck` | day 1 of each month 03:00, then once per tick until done | See below | 1 source per tick |
| `recheck_digest` | when a run finishes | One maintainer mail with every result that is not "unchanged" (9.3) | 2 reads, 1 insert |

### The monthly re-check (requirement 9)

One source per tick, so a run over 22 services takes about two hours of ticks and over 300 services about a day, and every tick stays small. For one source:
1. Fetch the URL with `redirect: "manual"`, following at most 3 redirects by hand (each counts as a subrequest, so 3 hops plus the D1 write fit easily), `User-Agent: SunsetWatch/1.0 (+https://watch.scriptsold.com/about; hello@scriptsold.com)`, a 10-second timeout, and at most 200 KB of body read (the rest is cancelled).
2. Reduce the body to readable text with a small tag and script stripper, collapse whitespace, hash it (SHA-256).
3. If the entry has a `quote`, check that the quote, normalised the same way, is still in the text (`quote_found`).
4. Classify: `dead` (404 or 410), `blocked` (401, 403, 429 or a challenge page), `unreachable` (other errors and timeouts), `moved` (the final URL is a different page, ignoring a trailing slash and letter case), `changed` (the hash differs from the last check, or a quote is missing), else `unchanged`. These are the classes of scriptsold's link checker (scripts/check-links.mjs, whose `classify` function is copied and tested again here).
5. A 429 or a `Retry-After` sets that source aside until the next run. One request per source per run, no retries.

The result is stored in `source_checks`, shown on the service page ("source re-checked 2026-12-01: unchanged", 7.6), and never changes a status, a date or an alert (9.3, D1). The job does not read robots.txt: it makes one ordinary GET to a public notice page once a month, identifies itself, and stops on any refusal. I list this in DD8 so you can say if you want robots.txt read as well.

## Pages and scripts

Static, no framework, no build step beyond `scripts/build-site.mjs`, which writes the per-service pages and the copied engine file. All JavaScript is same-origin, in files, with no inline script. A `_headers` file in `public/` sets the policy `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` and `Referrer-Policy: no-referrer`. API answers set `Cache-Control: no-store`.

| Page | File | Notes |
|---|---|---|
| Home and watch form | `public/index.html`, `app.js` | Tagline, how it works, coverage counts, the service checklist with search, the paste box, the email field, the disclaimer |
| Service | `public/service/<id>/index.html` (generated) | Status, date, summary, quote, source with read date, last re-check, replacement block, "watch this" button |
| Confirm | `public/confirm.html`, `confirm.js` | Reads `location.hash`, one button, clears the hash after use |
| Sign in | `public/signin.html`, `signin.js` | Email form; and the same fragment button page at `/signin` for the link |
| Manage | `public/manage.html`, `manage.js` | List, add and remove, what was sent, delete account |
| Unsubscribed | Worker-rendered HTML for `/u/*` | Says what happened, one Undo button |
| Privacy, About | `public/privacy.html`, `about.html` | Privacy states 11.1 and 11.2 in plain words; About names the re-check User-Agent and shows contact |
| 404 | `public/404.html` | Answers HTTP 404 through `not_found_handling` |

**Paste check** (requirement 2): `public/engine/detect.js` is the unchanged copy of scriptsold's `detect()`, and `public/paste.js` runs it on the pasted text in the browser with the registry JSON (a copy of the registry reduced to the fields detection uses). For a package.json it reads `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies` names; for a requirements.txt it reads each line up to the first of `==`, `>=`, `<=`, `~=`, `!=`, `[`, `;` or `#`, ignoring blank lines, comments and `-r`/`-e` lines, and lower-cases and normalises `_` and `.` to `-` for PyPI names. It checks them against `packages`. The pasted text is read only by this code, and a test fails if any other script reads the box or if the box's value reaches `fetch`. Each match shows its reason (line number or package name), is pre-checked and can be unchecked. No match says "No watched service was found. Only listed services are watched." (2.5).

**Accessibility and layout** (requirement 12): one stylesheet, CSS variables for a dark and a light theme chosen by `prefers-color-scheme`, a contrast test like scriptsold's `tests/a11y.test.js`, a 390 px and a 1200 px layout checked with a copy of scriptsold's `scripts/layout-harness.mjs` in headless Edge, every control with a `title` and an `aria-label` that contains its visible text, a skip link first, one `main`, form errors next to the field with `role="alert"`, and `prefers-reduced-motion` honoured.

## Repository layout

```
.kiro/specs/sunset-watch/   requirements.md, design.md, tasks.md
.kiro/steering/             product.md, tech.md, structure.md (carried-over rules, written in the first task)
data/registry.json          the copied registry (edited only here)
migrations/                 0001_init.sql, ...
src/worker.js               fetch() and scheduled()
src/api/                    subscribe, confirm, signin, session, me, watch, unsubscribe, requests, ses-events
src/jobs/                   sync, reminders, alerts, outbox, recheck, cleanup, daily-check
src/lib/                    db, tokens, crypto, sigv4, ses, registry, classify, text, limits, html
src/emails/                 confirm, signin, alert, maintainer (text and HTML from one data object)
public/                     the static site; public/engine/detect.js is a copy
scripts/                    build-site, entry (add | update | check), deploy, layout-harness (copied)
tests/                      node --test, tests/helpers/ (fake SES, fake D1 over node:sqlite, fake clock)
```
`package.json` has no dependencies and no dev dependencies; Wrangler is run with `npx`, as scriptsold's deploy does, and Node is 22 (`engines`).

## Adding and changing entries (requirement 8)

`node scripts/entry.mjs add` asks for id, name, status, date, summary, source url, read date and quote (and optionally hosts, path patterns, packages, replacement url and note), fetches the source with the same fetch code as the re-check, refuses a non-2xx page unless `--override "reason"` is given (the reason is stored in `source.override_reason`), shows whether the quote is in the fetched text, validates the whole registry with the test rules, and writes the file in the canonical format (stable key order, two-space indent). `entry.mjs update <id>` changes a status or date with a new source triple and appends the old state to `history`. `entry.mjs check` runs the registry tests and prints the problems. The change reaches production by `npm run deploy`, whose first Worker tick runs sync and creates the events (8.6).

## Deploy (requirement 13)

`npm run deploy` runs: tests (Node 22), the site build, `wrangler d1 migrations apply DB --remote`, `wrangler deploy`. It checks `wrangler whoami` first and stops with the "needs the owner" message if not logged in; it never logs in, creates tokens, attaches the domain or touches DNS. Creating the D1 database and setting secrets are one-time commands for the first deploy, done only when you ask. The deploy script's check after publishing fetches the Worker address and the 404 path (expecting HTTP 404).

## Tests (requirement 14)

All offline. Helpers: a D1 adapter over `node:sqlite` with the same `prepare/bind/first/all/run/batch/exec` surface, built from the real migration files; a fake clock; a fake SES (records requests, answers per script: 200, 400 not-verified, 429, 500, network error); a fake `fetch` for sources and the SNS certificate; a spy on `console`.

| Requirement | Tests |
|---|---|
| 1, 2 | Service list and counts from data; paste matching for code, package.json, requirements.txt with fixtures; the 2-entry limit is stated; paste box never reaches a request; no match message |
| 3 | Double opt-in, token single use and expiry, neutral answers, consent record, session cookie flags, CSRF origin check, account deletion, 3.6 |
| 4, 5 | Event creation from registry diffs; one email per subscriber per day; no duplicate across repeated runs and an interrupted run (property test, seeded); reminders at 30 and 7, none for a past date, new reminders for a changed date; alert content has a source link, a read date and the right replacement block for mapped, unverified and none |
| 6 | Unsubscribe by GET, by POST one-click, undo within and after 24 hours, per-service, suppression always wins (property test), headers present |
| 7, 8 | All integrity rules; CLI add and update with a fake fetch; refusal without a source or quote; sync once-only |
| 9 | Each result class from fake responses; manual redirects bounded; one source per tick; resume after interruption; quote missing; digest content |
| 10 | SigV4 against AWS's published test vector for a known request; error classes and retries; cap and reserve; no secret or header in any log or stored error; outbox row never sent twice; SNS signature accepted for a locally generated key and rejected for a changed message, a wrong topic and a non-AWS cert URL |
| 11, 12 | Retention clean-up; rate limits; privacy text equals what is stored; title and aria-label on every control; contrast; skip link, `main`, `lang`; no inline script; policy header; 404 status |
| 13 | Deploy script refuses without login and has no DNS or domain step (as scriptsold's test) |

SigV4 is checked against AWS's own worked example, not only against itself. The first live check list (not run until you set up the credentials): one confirmation email to your own address; whether SES accepts the `List-Unsubscribe` headers; CPU time per tick; the SNS round trip; the monthly job run by hand once.

## Decisions for you (answer in one line each; my recommendation is in bold)

- **DD1. One Worker with static assets instead of a Pages project.** **Yes.** Pages cannot run the cron. The requirement text said "Pages project"; this is the one deviation.
- **DD2. Alert and reminder emails go out once a day, at 01:00 UTC (10:00 in Japan), combined per person.** **Yes.** It makes "several events, one email" true, keeps sends predictable under the cap, and a new announcement waits at most a day. The alternative is immediate sending, which would split same-day events into separate emails.
- **DD3. Bounces and complaints.** **Build the SNS webhook in the first release and set up the AWS side yourself later; until then rely on SES's own suppression.** The alternative is SES suppression only, which protects the sender but leaves dead addresses on the list.
- **DD4. Undo of an unsubscribe works for 24 hours, then a new double opt-in is needed.** **Yes.**
- **DD5. Confirm and sign-in links open a page with one button (the token is in the URL fragment, so scanners cannot use it).** **Yes.** The cost is one extra click on those two links. The unsubscribe link stays one click, as you chose.
- **DD6. Daily send cap 150, of which 30 are reserved for confirmation, sign-in and maintainer mail.** **Yes.** 150 is below the 200 a day the sandbox would allow, so a retry storm cannot reach it. Raise it when you know the account's real quota.
- **DD7. Dependency-file matching uses a new `packages` field, checked against the SDK patterns, and covers 2 entries today.** **Yes.** The page says so. Adding package names for more entries is part of adding entries.
- **DD8. A third secret, `APP_SECRET`, for the keyed hash of suppressed addresses; and the re-check does not read robots.txt.** **Yes to both.** I can generate `APP_SECRET` locally and set it with `wrangler secret put` without printing it, once the Worker exists and you say go.
- **DD9. Until you attach watch.scriptsold.com in the dashboard, links in emails would point at a domain that does not answer.** **No real email is sent until the domain is attached.** Tests and checks use the workers.dev address. Say if you want it the other way round.
- **DD10. `List-Unsubscribe` in the SES `Headers` field is unverified.** **Build with `Content.Simple.Headers`, test it on the first real send, and write the raw-MIME version only if SES rejects it.**

## Implementation notes (added in task S2, 2026-11-30)

Two details changed while turning the design into code. Neither changes what a visitor or the owner sees.

- **Tokens are not stored in any form.** The design said confirm, sign-in and unsubscribe tokens are "stored only as hashes". The email is rendered when it is sent, long after the token was made, so a hash alone could not rebuild the link. Instead a token is `<row id>.<HMAC-SHA-256 of purpose, id and subscriber, keyed with APP_SECRET>`. The `tokens` table holds only the id, the subscriber, the purpose, the expiry and `used_at`, so a copy of the database cannot forge a token, and a token can be used once because the row is marked used in the statement that reads it. The unsubscribe token is `<subscriber id>.<HMAC>` with no row at all. Session cookies are random and only their SHA-256 is stored, as designed. The consequence: `APP_SECRET` must not be rotated while old emails matter, because every unsubscribe link in a sent email depends on it. The column `subscribers.unsub_hash` is dropped.
- **Event hashes include the old state.** `service_events.new_hash` is the SHA-256 of the old and the new state together, so a service that moves A, then B, then A again, then B again is the one case where the fourth change would be recognised as the second and not announced. It is rare, and the registry's own `history` records it.

### S6 implementation notes

- Suppression reasons: `unsubscribe` blocks alerts and sign-in, but a new explicit sign-up may start a new double opt-in (the confirmation email is still allowed). `not_me` (from "this was not me" on a confirmation, or unsubscribing while still pending) blocks everything. `bounce` and `complaint` block everything. `suppress()` only ever upgrades to a stricter reason. `unsuppress()` deletes only `unsubscribe` and `not_me`, and confirming again lifts an `unsubscribe`.
- An unsubscribed person's row and watches are deleted by the cleanup job 24 hours after unsubscribing (the Undo window). The keyed hash on the suppression list stays.
- Per-tick budget: the free plan allows 50 D1 queries and subrequests per invocation. The drain claims mail with `UPDATE ... RETURNING`, uses one combined eligibility query and a cached count of mail sent today. The alerts job handles 5 subscribers per tick. A tick is the drain plus at most one other job. A test runs 300 ticks (25 hours) with 30 subscribers and asserts each tick uses at most 50 queries.
- Known limitation: if the Worker stops between SES accepting a message and the outbox row being updated, that email can be sent twice. SES has no idempotency key for this call.

### S7 implementation notes

- `skipped` is the stored result for a 429 or a `Retry-After` answer (the schema already allowed it). A bot challenge page (200 with a "Just a moment" title or `cf-mitigated: challenge`) is stored as `blocked`, never as `changed`.
- The first check of a source has no earlier hash to differ from, so it is `unchanged` unless the entry's quote is missing. The previous result is kept in `note` as `was: <result>`, which the digest prints.
- The digest mail (`recheck_digest`) lists only results that are not `unchanged`. A run where everything is unchanged sends nothing. Scheduled dates that have passed and sources not checked for 45 days are in the daily check mail, not repeated in the digest. This differs slightly from the task text, to avoid sending the same line twice.
- The re-check job is last in the job order. While a run is going it is due every tick, so the daily jobs (01:00 to 01:20) and the digest come first. One run of 22 sources takes about 2 hours of ticks.
- A redirect target must be https; a redirect to plain http is stored as `unreachable`.

### S8 implementation notes

- The SNS certificate address must be https on `sns.<region>.amazonaws.com`, where the region is the one in `SNS_TOPIC_ARN`, with no port or credentials and a path ending in `.pem`. The certificate chain is not validated; trust rests on the https connection to that host and on the signature. The tests build a key and a minimal certificate structure on the spot, so they prove the key-reading and signature code, not AWS's real certificate. That is a live check.
- Without `SNS_TOPIC_ARN` the endpoint answers 404. Both the legacy field names (`notificationType`) and event-publishing names (`eventType`) are read.
- After a Permanent bounce or a complaint the subscriber row is set to `bounced` or `complained`, with its list, tokens and sessions deleted at once. The clean-up job deletes the row 24 hours later like an unsubscribed one. The suppression hash stays.

### S9 implementation notes

- Added `GET /api/rechecks` (latest result and date per service, `no-store`, nothing about a person) so a service page can show "Source re-checked <date>: ..." without a rebuild. `public/service.js` fills it in.
- All pages are generated by `scripts/site-pages.mjs` through one `shell()` so the skip link, landmarks, disclaimer and footer are the same everywhere. A test fails if a committed page differs from what the build writes.
- The service page link "Watch this service" goes to `/#watch=<id>`, which ticks that service on the home page.
- The privacy page is built from the `STORED` table in `scripts/site-pages.mjs`. A test compares its table names with `migrations/*.sql`, so a new table cannot ship without a sentence about what it holds.
- Page scripts export `init(document, window)` and run it only in a browser, so tests run them in a fake DOM with a fake `fetch` that records every request. `fetch` is called only in `public/lib/api.js`; only `public/paste.js` reads the paste box.
- Source wording: pages say "the source below says it ended", not "its own notice", because one baseline entry (Alexa) rests on a news report and not a vendor page.

### S11 implementation notes

- `scripts/entry.mjs` takes command-line flags (see the top of the file) instead of asking questions, and its pure core is `scripts/entry-core.mjs`. A source that cannot be read, or a page that does not contain the quote, is refused unless `--override "reason"` is given; the reason is stored in `source.override_reason`. An `update` always needs a new source address, read date and quote, and appends the old state to `history`.
- A baseline entry that is later updated keeps its starting status as the first item of its `history`; `tests/registry-copy.test.js` counts the 22 starting statuses that way.
- `scripts/deploy.ps1` makes only GET requests after the deploy, and a test lists the only wrangler calls it may contain (`whoami`, `d1 migrations apply`, `deploy`). On this computer it was run once with the placeholder database id and stopped with exit code 2 before contacting anything.
