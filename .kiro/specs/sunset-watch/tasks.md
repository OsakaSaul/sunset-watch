# Tasks: Sunset Watch by Scriptsold

Stage 3 of 3 (requirements, then design, then tasks). Written 2026-11-30. Requirements: requirements.md (168bf8b). Design: design.md (00fd5f2), approved 2026-11-30 with DD1 to DD10 as recommended. The owner said to run the tasks in order, commit and push after each, and stop only for a decision.

How each task ends: `npm test` passes (Node 22, offline, no real email), the work is committed with a message starting "Sunset Watch: S<n>", and pushed to origin/main. The box is ticked in this file in the same commit. A task that cannot be finished as written stops the run and says why.

Two implementation notes that change the design's wording, not its behaviour (also recorded at the end of design.md in S2):
- Confirm, sign-in and unsubscribe tokens are not stored at all, in any form. A token is `<row id>.<HMAC-SHA-256 of purpose and id with APP_SECRET>`, so the email can be rendered when it is sent, the database alone cannot forge one, and single use is enforced by the `tokens` row (`used_at`). The design said "stored only as hashes"; nothing usable is stored, which is stronger. Session cookies are random and stored as hashes, as designed. Because the unsubscribe link is derived from `APP_SECRET`, the secret must not be rotated while old emails matter.
- The `subscribers.unsub_hash` column is dropped for the same reason.

## Part 1: Foundations

- [x] S1. Scaffold, steering, test runner and helpers
  - `package.json` (no dependencies, `engines` Node 22.5+, scripts `test`, `build`, `entry`, `deploy`), `.gitignore` (already there), `wrangler.toml` as in the design (no routes, no custom domain, `database_id` placeholder), `.kiro/steering/{product,tech,structure}.md` carrying the rules listed in the requirements.
  - `scripts/run-tests.mjs`: runs `build`, then `node --test`; if the current Node is older than 22 it re-runs itself with `C:\Users\ritekit\nodejs22\node.exe` (or `SUNSET_NODE22`), and says so.
  - `tests/helpers/`: a D1 adapter over `node:sqlite` (`prepare`, `bind`, `first`, `all`, `run`, `batch` as one transaction, `exec`; throws on `undefined` like D1), built from the real `migrations/*.sql`; a fake clock; a fake SES `fetch` that records requests and answers from a script; a fake source-page `fetch`; a `console` spy.
  - `data/registry.json`: the copy of scriptsold/data/registry.json at commit 744da3d with the added `copied` key (`from`, `on`, `baseline_ids`, `sha256` of the original file). Copy `detect.js` unchanged to `public/engine/detect.js` with its original sha256 recorded.
  - Tests: the adapter (batch rolls back on error, `undefined` throws, numbered results), the clock, the fakes; the registry copy equals the recorded hash; `detect.js` equals the recorded hash.
  - _Requirements: 7.1, 14.1_
- [x] S2. Database schema, registry module, integrity rules, sync diff
  - `migrations/0001_init.sql` with the tables and indexes of the design (without `unsub_hash`; `tokens` without a hash column).
  - `src/lib/registry.js`: `registryRev`, `stateOf`, `replacementState`, `toServiceRow`, `validateRegistry`, `diffRegistry` (new, update, source_moved), `daysLeft`, `coverageCounts`. `scripts/build-site.mjs` first part: writes `src/generated/registry.js` (the registry as a JS module with its rev) and `public/registry.json` (entries without `mapping`, the fields detection and the page need).
  - Tests: every integrity rule (each fails on a broken copy of an entry: missing source, http source, impossible date, ended without date, moved with a date, duplicate id, a non-baseline entry without a quote, a `packages` name no pattern spells); `replacementState` for the 22 (6 mapped, 1 unverified, 15 none); `diffRegistry` cases; the first sync makes no events; generated module is current; coverage counts are 15, 2, 5.
  - Append "Implementation notes" to design.md (the two notes above).
  - _Requirements: 1.3, 1.4, 5.1 to 5.3, 7.1 to 7.5_
- [x] S3. Crypto, tokens, SigV4 and the SES client
  - `src/lib/crypto.js` (random bytes, base64url, SHA-256, HMAC, constant-time compare), `src/lib/tokens.js` (`mintToken`, `parseToken`, `verifyToken`), `src/lib/sigv4.js`, `src/lib/ses.js` (`sendEmail` with the error classes of the design: `sandbox`, `permanent`, `auth`, `transient`, `not_configured`).
  - Tests: SigV4 against AWS's published `get-vanilla` example (canonical request hash and final signature); a signed SES request has the headers and body of the design; every error class from fake responses; the secret and the request headers appear in no thrown error, no stored error text and no `console` call; `not_configured` when the secrets are missing.
  - _Requirements: 3.4, 10.1, 10.2, 10.5_
- [x] S4. Email templates
  - `src/emails/{confirm,signin,alert,maintainer}.js` returning `{ subject, text, html }` from one data object. Footer with sender, reason, unsubscribe link, privacy link, disclaimer and the postal address. Alert body per design (what changed, status, source link with read date, quote or "no quote recorded", days left, replacement block for mapped, unverified and none, stop-watching links). HTML escapes everything dynamic; no remote images; text and HTML carry the same words.
  - Tests: every alert field for each event kind; the three replacement blocks (and no FoxAPIs link for `none`); the unverified note; no endpoint path, price or performance figure appears; the signup link is exactly https://foxapis.com/signup?from=scriptsold; hostile service text is escaped; text and HTML contain the same links.
  - _Requirements: 4.3, 4.7, 4.8, 5.1 to 5.4, 10.7, 11.4_

## Part 2: The Worker

- [x] S5. API handlers, routing and security
  - `src/worker.js` (router, `ASSETS` fallthrough, `fetch` and `scheduled`), `src/api/*`: subscribe, confirm, signin, session, me, watch, delete account, service request, unsubscribe (GET, one-click POST, undo, per-service, discard), the in-memory limiter, JSON helpers (`no-store`, body limit, origin and content-type checks), cookie handling.
  - Tests: double opt-in end to end against the fake D1 and fake SES; neutral answers for known, unknown, suppressed and confirmed addresses; token single use, expiry and tampering; session cookie flags; origin check; 3 emails per address per day; account deletion; unsubscribe by GET and by one-click POST, Undo inside and outside 24 hours, per-service removal, suppression wins; the form answer never says "sent".
  - _Requirements: 3.1 to 3.6, 6.1 to 6.4, 11.1, 11.3_
- [x] S6. Jobs: outbox, sync, reminders, alerts, clean-up, daily check, tick
  - `src/jobs/*` and `src/jobs/tick.js`: drain with batch of 4, retry schedule, daily cap and reserve, priority; sync in chunks; reminders; alerts with `delivered_events`; clean-up; daily check; job leases and next-due calculation; one extra job per tick; each step isolated in try/catch.
  - Tests with a seeded generator: no (subscriber, event) pair is delivered twice across repeated and interrupted runs; the suppression list always wins; no alert without an event; reminders at 30 and 7, none for a past date, new ones for a changed date; events older than a watch are not sent; one email per subscriber per run; the cap and the reserve; retries and `failed`; a crash between two steps leaves nothing half-sent; `not_configured` leaves rows queued.
  - _Requirements: 4.1 to 4.6, 7.5, 8.6, 10.3, 10.4, 11.2_
- [x] S7. The monthly re-check
  - `src/lib/classify.js` (the classes of scriptsold's link checker, re-tested), `src/lib/text.js` (readable-text reduction, hash, quote search), `src/jobs/recheck.js` and the digest: one source per tick, manual redirects (at most 3), 200 KB body cap, 10 s timeout, fixed User-Agent, a 429 or `Retry-After` skips the source, resume after interruption, results stored, digest of everything not unchanged plus passed scheduled dates and stale sources, and a "run did not finish" notice.
  - Tests with fake pages for each class; the re-check never changes a status, a date or creates an alert event; the quote check; bounded subrequests per tick; resume; digest content.
  - _Requirements: 7.4, 7.6, 9.1 to 9.6_
- [x] S8. Bounce and complaint webhook
  - `src/lib/sns.js` (signature check, certificate URL check, DER key extraction, WebCrypto verify, topic allowlist) and `src/api/ses-events.js` (`SubscriptionConfirmation`, Permanent bounce, complaint).
  - Tests with a locally generated RSA key and a minimal hand-built certificate structure (stated plainly: this tests the key-extraction and verification code, not AWS's real certificate, which is a live check): valid signature accepted; changed message, wrong topic, non-AWS or non-https certificate URL and an unknown type rejected; a Permanent bounce and a complaint suppress and cancel queued mail; a Transient bounce does nothing.
  - _Requirements: 6.5, 10.6_

## Part 3: The site

- [x] S9. Pages, styles and scripts
  - `public/`: home with the watch form, the service checklist and search, and the paste check; per-service pages generated by `scripts/build-site.mjs`; confirm, sign-in, manage, privacy, about and 404 pages; `styles.css` (dark and light, reduced motion); `_headers` (policy, referrer, no-store where needed); `app.js`, `paste.js`, `confirm.js`, `signin.js`, `manage.js`. `public/lib/deps.js` (package.json and requirements.txt parsing) and the matching of `packages`.
  - Tests: title and `aria-label` on every control and link; `lang`, viewport, skip link first, one `main`; no inline script; the policy header; disclaimer on every page; copy rules (no performance figures, no model or vendor names beyond service names, no underscores outside code); contrast of every text pair in both themes computed from the CSS variables; the paste box's value never reaches `fetch` (a fake-DOM run of the scripts); paste matching for code, package.json and requirements.txt with fixtures including the 2-entry limit and "no match"; the privacy page states exactly what the database stores.
  - _Requirements: 1.1 to 1.5, 2.1 to 2.5, 11.5, 11.6, 12.1 to 12.6_
- [x] S10. Layout check in a real browser, and the accessibility record
  - A copy of scriptsold's `scripts/layout-harness.mjs` adapted to 390 px and 1200 px; run in headless Microsoft Edge on the home page, a service page, confirm, sign-in, manage, privacy and 404, in both colour schemes; fix what it shows; write `docs/accessibility.md` with what a test asserts, what was measured, and what was not checked.
  - _Requirements: 12.3, 12.4, 14.4_

## Part 4: Operations and evidence

- [x] S11. Entry commands, deploy script, README and owner steps
  - `scripts/entry.mjs` (`add`, `update`, `check`) with a pure core that tests drive through a fake fetch; `scripts/deploy.ps1` (login check, tests, build, migrations, deploy, post-deploy checks including an unknown path answering 404; never logs in, creates tokens, attaches the domain or touches DNS); `README.md`; `docs/owner-steps.md`: the Cloudflare dashboard cron check, D1 creation, the three secrets, attaching watch.scriptsold.com, the SES identity policy, the SNS topic and configuration set, the first live checks.
  - Tests: the entry core refuses a missing source, quote or read date, a non-2xx source without an override, and writes the canonical format; `update` appends history; the deploy script has the checks and none of the forbidden steps.
  - _Requirements: 8.1 to 8.6, 13.3 to 13.5_
- [x] S12. Whole-project check and run log
  - Run the full suite and the build, check the repository for secrets with the shapes of the hooks' list, write `docs/run-log.md` (test counts per task, failures met on the way, measurements, what was not run live), update the README status, and report. **The run stops here.** Everything up to this point is local and offline.
  - _Requirements: 14.4, 14.5_

## Part 5: First deploy (needs the owner; not part of the run)

- [x] S13. First deploy and live checks, only when the owner says go
  - **Done 2026-12-01**; the SNS round trip (item 6 of the owner's list) was proven live on 2026-12-12: a simulator bounce reached `/ses/events` and wrote a `bounce` suppression within 3 s (see `docs/run-log.md`). Done: database, `APP_SECRET`, deploy, domain, GET checks, first re-check, CPU readings, SES credential and configuration set (owner), first real sends accepted by SES, the owner's sign-up confirmed. Not yet seen live: whether SES keeps the `List-Unsubscribe` headers, because only alert emails carry them and no alert has been sent yet.
  - The owner checks the account's cron triggers, then says go. Then: create the D1 database and put its id in `wrangler.toml`, set `APP_SECRET` (generated locally, never printed), apply migrations, deploy, check the workers.dev address (the unknown-path 404, the health answer, a subscribe request that must say "sending" and leave a queued row, the cron tick draining it as `not_configured`). The owner sets the two SES secrets and attaches the domain; then the first real send goes to the owner's own address only. List.Unsubscribe acceptance, CPU time per tick and the SNS round trip are checked and recorded in `docs/run-log.md`.
  - _Requirements: 10.5, 13.1, 13.4, 14.5_

- [x] S14. Every database insert logs its errors
  - `src/lib/db-log.js` wraps the database the Worker uses, so a failed INSERT (run, all or batch) logs `db_insert_failed <table> <reason>` (table and constraint only, never a value) and still throws. Tests: `tests/db-log.test.js`; no other source file may read `env.DB`.
- [x] S15. SNS confirmation fix
  - Workers' fetch throws on `redirect: 'error'` (Node accepts it), so every SNS message failed at the certificate fetch and the subscription stayed pending. Both fetches use `'manual'` (a redirect is still refused as a non-200). A rejected message logs one fixed reason word. The fake fetch of the tests now throws on `'error'` like Workers, and a test forbids it anywhere in the code. The DER reader was checked against the four real certificates of sns.us-east-2.amazonaws.com.
- [x] S16. Sign up and sign in from the header
  - "Sign in" and a filled "Sign up" on every page, each a small dialog with one email field. Sign-up needs no services (chosen on /manage after confirming). Sign-in for an address with no active account sends a sign-up link; the answer on screen is the same in every case. The sign-in link lands on /manage. `GET /api/whoami` drives the signed-in header and costs no database query without a cookie.
- [x] S17. Redesign: one dense table, one stylesheet
  - Neutral palette, one sans and one mono face, colour only for status. Home: one line, the counts, the search-or-paste field, then one row per API (checkbox, name, status dot and date, More). The same row style on /manage and /calendar. "How it works" and "What is watched" moved to /about. 28 of 28 rows fit at 1440x900.
- [x] S18. Click to inbox
  - Link emails were already sent at once through `ctx.waitUntil`; the cron only retries. Measured live: see `docs/run-log.md`.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| 1 Choosing what to watch | S2, S9 |
| 2 Finding services in code | S9 |
| 3 Accounts | S3, S5 |
| 4 Alerts | S2, S4, S6 |
| 5 Replacement | S2, S4 |
| 6 Unsubscribing | S4, S5, S8 |
| 7 Registry integrity | S1, S2, S7 |
| 8 Adding entries | S6, S11 |
| 9 Monthly re-check | S7 |
| 10 SES | S3, S6, S8 |
| 11 Privacy and abuse | S5, S6, S9 |
| 12 Pages and accessibility | S9, S10 |
| 13 Hosting and deploy | S11, S13 |
| 14 Tests and evidence | every task, S12 |
