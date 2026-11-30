# Run log

The run of tasks S1 to S12 on the maintainer's computer, 2026-11-30 and after. Everything here is local and offline. Nothing was run against real Amazon SES, real Cloudflare or a real inbox. Task S13 (first deploy and live checks) has not started.

## Test counts

`npm test` is `node scripts/run-tests.mjs` (builds the generated files, then `node --test` under Node 22). Cumulative counts at the end of each task, all passing, none skipped except one Windows-only test on other systems:

| After | Tests |
|---|---|
| S1 to S5 (schema, crypto, SigV4, SES client, outbox, tokens, API handlers) | 139 (counted at the start of S6; not recorded task by task) |
| S6 jobs: outbox, sync, reminders, alerts, clean-up, daily check, tick | 218 |
| S7 monthly re-check and digest | 234 |
| S8 bounce and complaint webhook | 250 |
| S9 pages, scripts, paste check, privacy page | 367 |
| S10 layout check | 367 (the check runs in a browser, outside `npm test`) |
| S11 entry commands, deploy script, owner steps | 384 |
| S12 | 384 |

30 test files. The property-style tests (seeded generator, no repeated alert, no alert from a re-check, caps and reserve) are in `tests/jobs-alerts.test.js` and run inside `npm test`.

## Failures met on the way, and what was done

- S6, sync: a first sync that restarted half way was treated as a normal sync and would have created alert events for the 22 starting services. Found by a test that restarts the job; the seed flag is now kept in the job state until the first sync has finished.
- S6, budget: the outbox drain had to be reworked to fit the free plan's 50 queries per invocation. The drain now claims rows with one `UPDATE ... RETURNING`, uses one eligibility query and a cached count of mail sent today, and the alerts job handles 5 subscribers per tick. A test runs 300 ticks and asserts at most 50 queries each.
- S6, re-subscribe rule: unsubscribing and signing up again needed to differ from "this was not me", a bounce and a complaint. The suppression list now has reasons (`unsubscribe`, `not_me`, `bounce`, `complaint`); see the design notes.
- S7: three of my first test runs failed because two checks in the same millisecond share a run id (a test artefact: real runs are minutes apart) and because the test used a service id that is not in the registry. Fixed in the tests.
- S9: the copy test caught the word "shut down" in my own sentence about a moved service (it must never be called shut down), underscores in table names on the privacy page (now in `<code>`), and a wrong expected service name. A review of the wording also changed "its own notice" to "the source below", because the Alexa entry rests on a news report, not a vendor page.
- S10: the first layout run produced no output. The harness started Edge with a blocking call while the server it loads from ran in the same process; it now starts Edge asynchronously. The run then showed checkboxes of 22 px and menu links of 21 px; both were enlarged.
- S11: `$home` is a reserved variable in PowerShell, so the deploy script's page variable was renamed; a test caught that `curl -D` (save headers) looked like `-d` (send data); the scan of wrangler calls matched error messages and was limited to real invocations. A stale `HEAD.lock` left by an interrupted piped git command was removed after checking that no git process worked on this repository.

## Measurements

Per-tick cost, `node scripts/measure-ticks.mjs 120` (120 subscribers each watching 3 services, 2 change events, 36 hours of ticks, fake SES and fake source pages). Counts are database queries plus outgoing requests, which the free plan limits to 50 per invocation together:

| Job in the tick | Ticks | Most queries | Most outgoing requests | Most together |
|---|---|---|---|---|
| none besides the outbox | 349 | 10 | 1 | 10 |
| sync | 3 | 12 | 0 | 12 |
| reminders | 2 | 10 | 0 | 10 |
| alerts | 50 | 40 | 4 | 44 |
| clean-up | 2 | 29 | 4 | 33 |
| daily check | 2 | 35 | 4 | 39 |
| re-check (one source) | 23 | 32 | 5 | 37 |
| re-check digest | 1 | 12 | 0 | 12 |

Worst tick: 44 of 50 (the alerts job, while the outbox sends 4 emails). 123 emails were accepted in the run (120 alerts, 3 to the maintainer) and none stayed queued. This is a count, not a time. CPU time per tick is a live check.

Layout (headless Edge 158, dark and light, 390 and 1200 px, 8 pages): no sideways scrolling, no element past the page edge. Details in `docs/accessibility.md`.

Build: `npm run build` writes 7 pages plus one page per service (22), 29 pages in all, and the registry copies.

## Secret scan

All 128 tracked files were scanned for bearer tokens, `api_key` assignments, hex strings of 32 or more characters, base64-looking strings of 40 or more characters and the prefixes `sk-`, `pk_`, `ghp_`, `xoxb-`, `AKIA`. Matches were in six files and all are public or fake values: SHA-256 digests in `data/registry.json` and the generated copies, URL path patterns in the registry copy, AWS's published SigV4 test key and test digests in `tests/sigv4.test.js`, the SHA-256 of "abc" in `tests/tokens.test.js`, and a made-up placeholder token in `tests/site-scripts.test.js`. No `.env`, `.dev.vars` or key file is tracked; `.gitignore` lists them.

## Not run live

- No email was sent through SES. The SigV4 signer is checked against AWS's published worked example, and the request shape against a fake. Whether SES accepts the `List-Unsubscribe` headers is unknown.
- The Worker, the D1 database and the cron trigger were never deployed. D1 is stood in for by `node:sqlite` with the real migration files; their behaviour is the same for these queries as far as the tests can say, but D1's own limits (rows scanned, 50 queries) are only counted, not enforced.
- CPU time per tick on Cloudflare's free plan (10 ms) is unknown.
- The SNS signature code was tested with a key and a minimal certificate made on the spot, not AWS's real certificate.
- The monthly re-check read no real page. Real sites may block it, redirect or change.
- Keyboard order, screen reader speech, zoom and forced-colors mode were not checked by hand.
- The account's Cron Trigger count was not read (the owner checks it in the dashboard).

## What the owner does next

`docs/owner-steps.md`, steps 1 to 7.

## First live run, 2026-11-30 (T3463)

- Cloudflare: wrangler already signed in. D1 `sunset-watch` created (region APAC), 1 migration set applied by the deploy script. `APP_SECRET` generated here and piped straight to Cloudflare: never shown, never written to a file.
- Cron triggers: wrangler has no command listing the account's. Among this computer's projects only this one declares a schedule. Cloudflare accepted the `*/5 * * * *` trigger, which it would refuse over the account limit.
- Deployed with `scripts/deploy.ps1`: 8 of 8 GET checks passed on the workers.dev address, then 8 of 8 on https://watch.scriptsold.com (custom domain, no earlier DNS record).
- Pages: 28 of 28 answered 200 (one 522 once while the address was switching on, then 10 of 10 retries 200). There is no sitemap file by design.
- Paste check (headless browser, 390 px): clearbit-logo, bing-search and google-custom-search ticked; nothing was sent while checking; the pasted code never left the browser.
- Sign-up (hello@scriptsold.com): 202. A cross-origin POST answered 403.
- BUG on first run: the sign-up came before the first scheduled run, so the service list was not yet in D1 and the confirm mail was marked failed for good. Fixed in `src/lib/outbox.js` (it now waits and retries) with `tests/outbox-before-sync.test.js`. Verified live: queued as transient, then queued as not_configured once the list was copied. The one failed test row was set back to queued.
- First scheduled run came at 14:10 UTC, some minutes after the first deploy.
- CPU per scheduled run from `wrangler tail`: 19 ms (first sync), 8 ms, 10 ms, 20 ms (re-check), 10 ms (re-check). All outcomes ok. The free plan states 10 ms, so two of five were over it. Watch Workers & Pages, sunset-watch, Metrics for "exceeded CPU" errors.

## First monthly re-check, 2026-11-30 (T3463, second half, read at about 16:25 UTC)

- Forced due at 14:13 UTC; one source per scheduled run. All 22 were checked once between 14:25 and 16:10 UTC (D1 `source_checks`: 22 rows, 22 different services, one run id). The digest job ran at 16:20 UTC.
- Result: 21 "unchanged", 1 skipped (`pinterest-v3-v4`: HTTP 429, the site asked to slow down; left until the next run). None moved, dead, blocked or unreachable.
- What "unchanged" means here: this was the first run and no entry in the list carries a quote, so there was nothing to compare against. It shows the page answered at the same address. This run stored the first text fingerprints.
- The next scheduled re-check is 2026-12-01 03:00 UTC. It is the first that can report "changed". Pages with moving content may show as changed without any real change to the notice: read the page before acting.
- Mail held, nothing sent: 2 rows in `outbox`, both `queued` / `not_configured` (1 sign-up confirm, 1 maintainer digest: "1 of 22 sources need a look").
- Counts: subscribers 1 (the test sign-up), source_checks 22, outbox 2, jobs 7. No job holds an error.
- One more scheduled run watched with `wrangler tail`: CPU 6 ms, outcome ok, no exceptions. With the five earlier ones (19, 8, 10, 20, 10 ms), 2 of 6 were over the free plan's 10 ms: the first sync (19 ms) and one re-check run (20 ms).
- Live at the same time: `/api/health` ok, `/api/rechecks` and the home page 200.
- `docs/owner-steps.md` corrected: IAM user name `sunset-watch-sender`; no sandbox step (production access confirmed in T3451); two emails now wait.
