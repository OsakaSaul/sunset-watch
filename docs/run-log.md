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

## Dead-API Guard and API Sunset Calendar, 2026-12-01
Spec: `.kiro/specs/dead-api-guard/`. Tasks G1 to G7 done; G8 is the report. S14 (every database insert logs its errors) was done first. S13 stays open: **blocked: owner step** (the SES key and the SNS topic).

### Results
- Tests: 507, all passing (from 391 at the start of this run). New files: `db-log`, `registry-fields`, `guard-lookup`, `guard-scan`, `guard-mcp`, `guard-package`, `calendar`, `indexnow`.
- Registry: 28 entries, 0 problems, 1 warning (Lusha's date has passed). Six were added from official notices with `scripts/entry.mjs` (CircleCI GraphQL Unstable, SheerID static tokens, New Relic REST v2 deployments, Google SecOps legacy APIs, BigQuery Storage v1beta1, Shopify script tags). Lusha and Google Custom Search gained notice facts. 19 of the 22 starting entries are marked official (the source is on the vendor's own domain, judged by the address); three are not (Yahoo BOSS, Alexa, LinkedIn Open APIs).
- Calendar: 9 pages (the list and 8 shutdown pages), 9 iCal files (one feed and 8 single events) and one RSS feed, all live at https://watch.scriptsold.com (HTTP 200, right content types, checked by the deploy script and again by hand). The sitemap lists 40 addresses.
- IndexNow: one ping for 41 addresses (the 40 in the sitemap and the feed) after the deploy, accepted. Only the production address can be pinged; the record of what was sent is `.indexnow-state.json` (ignored by git).
- Guard package: `npm run pack:guard` makes `dist/dead-api-guard-0.1.0.tgz` (16 files, 32 KB, no dependencies). It was run through `npx --package=<tarball> dead-api-guard` in a temporary git repository: the hook printed the finding on commit and let the commit through; with `--strict` the same finding blocked the commit (exit 1, no commit made).
- Per-tick cost with the real 28 entries: worst tick 44 of 50 (alerts), the re-check takes 29 ticks (28 sources and the digest).
- Layout, headless Edge 158, 390 and 1200 px, both palettes, list page and three shutdown pages: no sideways scrolling, nothing past the page edge.

### Failures met on the way
- The first run of the guard through `npx` printed nothing. A bare Windows path (`C:\...\x.tgz`) given to `npx` is misread by npm; `npx --package=<path> dead-api-guard` and a `file:` address work. The README now says so. Installed copies and the shim were fine.
- Three of six new entries were refused by `entry.mjs` because the plain fetch could not see the quote (pages built by script). Two were added with a stored override reason (SheerID, New Relic). Google SecOps was refused in one dry run and accepted in the real run, so its page text differs between requests; its quote was verified by the tool when written. Expect the monthly re-check to report "changed" for the two overridden entries every month.
- A new copy rule caught words in my own entries (`pricing`, `NOT_FOUND` as text), and the "moved is never called shut down" test read the menu text; both fixed (the entries reworded; the test reads the page body only).
- Tests that assumed 22 entries now use a fixed list of the 22 starting entries (`tests/helpers/baseline.js`).
- My own edit script corrupted `tests/calendar.test.js` once (a `$` followed by a backtick in a replacement string is special in JavaScript). Caught by `node --check` and repaired; the tests then ran.
- The layout harness first rendered the calendar's "light" run dark: it only forced light on `styles.css`. Fixed and re-measured.
- A `package.json` edit with a PowerShell backtick escape in single quotes broke the file for one commit; fixed in the next commit before pushing.

### Not run or not checked
- The MCP server was tested with a spawned process and hand-written JSON-RPC messages, not inside Claude Code, Cursor, Kiro or VS Code. The install snippets follow each tool's documented configuration format as I know it; I did not look them up again in this run or try them in each tool.
- `npx dead-api-guard` does not work for anyone until the package is published to npm (owner step 37).
- Whether search engines index or show the new pages is unknown. IndexNow accepts a ping without confirming anything else.
- Real calendar apps were not asked to import the `.ics` files; the files were checked against the iCal structure rules in tests (balanced blocks, CRLF, 75-byte lines, one-day all-day events, unique UIDs).
- The guard knows only the 28 services in the registry and says "unlisted" for the rest; that is not a statement that an API is live.
- The IndexNow key is public by design and is also written in `scripts/site-pages.mjs` from an earlier commit; nothing in this run printed or logged it.

## Owner decisions of 2026-12-01 (G9 to G12)
- **Repository public.** Before the change, every commit's added lines were scanned for key shapes: four matches, all fake test values (`test-app...`, `test-sec...`, `SECRET-I...`); no key, `.env`, `.pem` or credentials file was ever committed. The repository was then made public with `gh repo edit --visibility public`.
- **Install without npm.** The root `package.json` now has `bin: { "dead-api-guard": "guard/cli.js" }`, so `npx -y github:OsakaSaul/sunset-watch <command>` runs the guard. Run from an empty folder with an empty npm cache: `check` printed the Proxycurl result in 9 s (first download). In a fresh folder the MCP server answered `initialize`, `tools/list` and `check_api` over stdio, `init` wrote a hook calling the same address, and a commit with a dead call printed the finding and went ahead (warn only). The warn-only hook ends with `|| true`, so it never blocks a commit even when `npx` cannot run.
- **Lusha V2.** The status stays "scheduled" (shown as deprecated) with `status_note`: "retirement date 2026-11-30 passed; no shutdown confirmed by vendor". The guard and the calendar page show the note; the daily maintainer mail no longer repeats the passed date; the source is still re-checked monthly.
- **Re-check of overridden entries.** An entry with `source.override_reason` (SheerID, New Relic) is no longer judged by its scripted page: no quote check and no text hash, so no monthly "changed". A dead, moved, refusing or silent page is still reported. Tested with an overridden entry and a control without an override.
- **Owner steps.** The npm steps (32 to 38) and the search console steps (39 to 42) are removed; the rest of that section went with them, its decisions taken here.
- **Badge.** `https://watch.scriptsold.com/badge/<owner>/<repo>.svg`. Live results: OsakaSaul/sunset-watch "0 dead APIs"; vasu-devs/JustHireMe and microsoft/MM-REACT "1 dead API"; tweepy/tweepy and clearbit/clearbit-node "0 dead, 1 deprecated"; a missing repository and torvalds/linux "not checked". This repository needed a `.deadapiguardignore` (it names dead APIs on purpose in tests, pages and docs) to read 0; with it, a scan of every tracked file finds nothing.

### What the badge's CPU taught
- First version: one live request ran to 339 ms of CPU and Cloudflare stopped it (`exceededCpu`, HTTP 503 error 1102). Fixes, each measured: a literal check before the line scan (an ordinary 385 KB file from about 200 ms to about 1 ms); the ignore file fetched first so ignored files are not read (this repository from about 155 ms and an unfinished scan to 9 ms); a stop after 150 ms of scanning; files over 256 KB skipped (one 950 KB JSON file took 340 ms by itself, because the SDK pattern `bigquery\.storage\.v1beta1` let the word "storage" through the literal check; it now looks for the longest required word, "v1beta1"); the archive capped at 20 MB decompressed, because decompressing costs about 7 ms per MB whether or not a file is read.
- After the fixes, local measurements of whole requests: expressjs/express 16 ms, pallets/click 16 ms, microsoft/MM-REACT 156 ms, the two archives over 20 MB 155 and 236 ms (both answer "not checked"). Live, `wrangler tail` on fresh scans before the last two fixes: 1 to 142 ms for ordinary repositories, all answered. The free plan states 10 ms per request; the platform evidently allows bursts (requests of 50 to 150 ms were answered), but how much is not documented, so the badge keeps well under the one observed limit.
- Not checked live: the CPU of a fresh scan after the last fix (20 MB cap). The badges requested after that deploy were all answered from the cache.

## Redesign, SNS fix and link-email timing, 2026-12-01
- **SNS stayed "Pending confirmation"**: every message from SNS, the confirmation included, got a 403. Cause, found by running the same calls in the Workers runtime (`wrangler dev`): Workers' `fetch` throws `TypeError: Invalid redirect value, must be one of "follow" or "manual"` for `redirect: 'error'`, which Node accepts, so the tests never saw it. It failed at the certificate fetch and the `catch` turned it into a plain "not verified". Fixed with `'manual'` (a redirect is still refused). RSA with SHA-1, needed for signature version 1, works in Workers (checked the same way). The DER reader gave the same public key as Node's X.509 parser for all four certificates of sns.us-east-2.amazonaws.com. Live after the fix: a message with a fake signature got `sns_rejected SubscriptionConfirmation cert_status`, so the certificate fetch now completes in production. Waiting for the owner to press Request confirmation; a `wrangler tail` runs to record it.
- **Link emails are sent at the click** (`ctx.waitUntil`, first attempt in the same request; the cron only retries). Measured live from the click to SES accepting the message (from the outbox row):

| Click | Address | Email | Click to SES |
|---|---|---|---|
| Sign up, 06:09:15.596 UTC | hello@scriptsold.com (already confirmed) | sign-in link | 0.98 s |
| Sign in, 06:09:24.236 UTC | hello@scriptsold.com | sign-in link | 0.54 s |
| Sign up, 06:09:46.841 UTC | success@simulator.amazonses.com (new) | confirmation | 0.68 s |
| Sign in, 06:09:56.016 UTC | success@simulator.amazonses.com (no account) | confirmation (sign-up link instead) | 0.58 s |

  The time from SES to the inbox could not be measured from here: the hello@ inbox is not readable by this tool. The owner can compare the click times above with the arrival times.
- **Redesign**: header Sign in and Sign up dialogs on every page; sign-up with no services; sign-in without an account sends a sign-up link; the sign-in link opens /manage; `GET /api/whoami` for the header. One stylesheet (the calendar's own was removed): neutral greys, one sans and one mono face, colour only for status. Home, /manage and /calendar share one dense row style.
- **Rows on one screen**, headless Edge driven through the DevTools protocol with device emulation (`node scripts/screenshots.mjs`; a plain `--window-size=390` cannot be used, because a headless window on Windows is at least about 500 px wide and the page was laid out wider and cropped): 1440x900, home 28 of 28 rows, /manage 28 of 28, /calendar 23 of 23, row 24 px; 390x844, home 13 of 28, /manage 14 of 28, /calendar 11 of 23. No page scrolls sideways at either width. Screenshots: `docs/screenshots/` (light, and `-dark` copies).
- Faults found on the way: two elements with the same id on /signin (its own form and the header dialog); a FoxAPIs address written in a page script (now part of /registry.json); install commands (`pip install proxycurl`) not matched by the browser paste check; status cells 2 px taller than one line because of middle-aligned inline pieces; rows 26 px because of the "More" button height.
- Tests: 546, all passing.

## SNS round trip and inbox delivery, 2026-12-12 (CC row 4893)
- **SNS subscription is confirmed.** Proof without AWS access: SNS only delivers notifications to a confirmed subscription, and one arrived. Sign-up for `bounce@simulator.amazonses.com` at 03:42:29 UTC: outbox row 9 `confirm` `accepted` 03:42:31.086, then `POST /ses/events` answered 200 at 03:42:32 (wrangler tail), a `bounce` row in `suppressions` at 03:42:32.675, and subscriber 3 set to `bounced`. Click to suppression: about 3 s.
- **Inbox delivery.** Sign-in link to hello@scriptsold.com (03:42:57 UTC) and a sign-up confirmation to the owner's Gmail (03:43:05 UTC) both reached the Gmail inbox (found by Gmail search, which skips spam): "Your Sunset Watch sign-in link" and "Confirm your email for Sunset Watch". hello@scriptsold.com forwards to that Gmail.
- The configuration set sends only hard bounces and complaints to SNS, so a delivered email produces no event; delivery is proven by the inbox instead.
- Left in place: the simulator subscriber (bounced) and its suppression row; the owner's Gmail sign-up is pending and removed by the app after 7 days unless confirmed.
- Still not seen live: SES keeping the `List-Unsubscribe` headers (only alert emails carry them; no alert has been due yet).
