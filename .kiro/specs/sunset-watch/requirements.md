# Requirements: Sunset Watch by Scriptsold

Stage 1 of 3 (requirements, then design, then tasks). Written 2026-11-30. Approved by the owner on 2026-11-30 with the answers listed under "Approved decisions" at the end; the lines they change are edited in place. This project lives in its own folder, C:\Users\ritekit\sunset-watch. The scriptsold repository is frozen for judging and nothing in it is changed; files are copied from it, never edited there.

## Introduction

Sunset Watch tells a developer when an API their code calls is dying. The developer picks the APIs (by checking a list, or by pasting code, a package.json or a requirements.txt), confirms their email address, and gets an email when one of those APIs announces a shutdown, a deprecation date or a change of date. Each alert carries a dated link to the notice it rests on, and, when one is known, the FoxAPIs replacement.

Tagline: "Status pages tell you it's down. Sunset Watch tells you it's dying."

Address: https://watch.scriptsold.com. Sender: hello@scriptsold.com. Hosting: Cloudflare Pages, a Worker and D1, free tier, as a separate project.

Who it is for: developers and founders with old scripts or services that depend on third-party APIs, the same people Resurrect (https://scriptsold.com) serves.

## What the starting material holds (facts, with where each comes from)

- The registry to copy is C:\Users\ritekit\scriptsold\data\registry.json (read 2026-11-30). It has 22 entries: 15 ended, 2 scheduled, 5 moved. Every entry has `source.url` and `source.read_on`. The two scheduled entries are Lusha Person API v2 (end date 2026-11-30, which is the day this was written) and Google Custom Search JSON API (2027-01-01). The 5 moved entries have no end date. So at launch only one entry has an end date in the future. The first value most visitors get will be "this API has already ended" and the sourced date, not a warning. Coverage grows only as entries are added (requirement 8).
- Each entry also has `hosts`, endpoint path patterns and, for 2 entries (Proxycurl and Clearbit Enrichment), SDK import patterns. That is the data Resurrect's engine uses to find a call in code. The engine (scriptsold/src/detect.js) is MIT-licensed plain JavaScript and can be copied.
- 22 pages exist at https://scriptsold.com/dead/<id>/, one per registry id (checked live on 2026-11-30). 7 of the 22 entries have a FoxAPIs mapping. One of those 7, Alexa, is marked "unverified: endpoint not in the published contract" and its page says so. The other 15 have no FoxAPIs equivalent. Entries added later to Sunset Watch will have no page on scriptsold.com, because that repository is frozen.
- Cloudflare limits, read 2026-11-30 from developers.cloudflare.com/workers/platform/limits and /d1/platform/limits and /pricing:
  - Workers Free: 100,000 requests per day, 10 ms CPU time per invocation, 50 subrequests per invocation (a D1 query counts as one), 5 Cron Triggers per account, a Cron Trigger invocation may run 15 minutes of wall time.
  - D1 Free: 5 million rows read per day, 100,000 rows written per day, 5 GB in total, 500 MB per database, 10 databases, 50 queries per Worker invocation (a `db.batch()` counts as one).
  - These quotas belong to the Cloudflare account, not to a project.
- Amazon SES, read 2026-11-30 (docs.aws.amazon.com/ses/latest/dg/request-production-access.html and aws.amazon.com/ses/pricing):
  - A new SES account starts in a sandbox: mail only to verified addresses, 200 messages per 24 hours, 1 message per second. Production access has to be requested per region.
  - Price on the Essentials plan: $0.16 per 1,000 emails. SES is not covered by Cloudflare's free tier.
- Not known to this stage: the SES region, whether the account is out of the sandbox, whether DKIM and DMARC are set for scriptsold.com, and which variable names the credentials use. Kiro refused to open C:\Users\ritekit\sonic-spotter-hq\.env when asked to list variable names, and nothing was read from it. Nothing in this spec depends on reading it. See D7 and the open questions.

## Carried over from Resurrect's steering (to confirm with D6)

These are the rules in scriptsold/.kiro/steering that still make sense here. They are listed so they apply from the start.
- Honest first: never invent a date, a status or a reason. Never call something shut down unless its own vendor notice says so. Every alert has a dated source link. No source, no entry.
- Names of services appear only to say which service the code calls. Every page carries the disclaimer "Not affiliated with, endorsed by or sponsored by the services named here."
- No performance figures. Counts come from the data.
- Pasted code and API keys are never stored or logged.
- A key or secret is never committed or printed. Every dynamic response sets `Cache-Control: no-store`.
- WCAG 2.1 AA, reduced motion respected.
- Plain JavaScript, ES modules, `node --test`. No AI or model calls in the app.
- One rule does not carry over: Resurrect's "no database, KV or R2". Sunset Watch needs D1.

## Glossary

- Service: one registry entry (for example "Proxycurl"). A subscriber watches services.
- Watch list: the services one subscriber has chosen.
- Subscriber: an email address that has completed double opt-in.
- Notice: the vendor's or a news page's text that states a status or a date. A notice is recorded as a source URL, the date it was read, and a short verbatim quote.
- Change event: a recorded change to a service that can cause alerts: a new service, a changed status, a changed or new date.
- Alert: one email that tells a subscriber about one or more change events on services in their watch list.
- Reminder: an email sent a fixed number of days before a sourced end date (D2).
- Maintainer: the owner of this project, the only person who can change the registry.
- Re-check: the monthly fetch of each service's source page to see whether it still answers and whether it changed.

## Requirement 1: Choosing what to watch

**User story:** As a developer, I want to list the APIs my code calls, so that I hear about the ones that are ending.

1.1 THE home page SHALL show the list of services with name, status word (ended, scheduled, moved) and date when there is one, each with its source link, and a search box that filters the list.
1.2 THE visitor SHALL be able to check any number of services and submit them with an email address in one step.
1.3 THE page SHALL state how many services are watched and how many are ended, scheduled and moved, counted from the data. IF a service the visitor needs is not in the list THEN THE page SHALL say plainly that only listed services are watched, and give a way to ask for one: a form that stores only the service name and a URL the owner can read, with no email address needed (D10).
1.4 THE status words SHALL be exact: ended means the vendor's notice says it ended; scheduled means it is still live with an announced end date; moved means no end date is published and it is never called shut down.
1.5 Entries that are already ended SHALL be offered too, with the sentence that they have already ended, because the visitor may not know it.

## Requirement 2: Finding services in code or a dependency file

**User story:** As a developer, I want to paste my code or dependency file, so that I do not have to remember every API I call.

2.1 THE page SHALL accept pasted code, a package.json or a requirements.txt in a text box and check the matching services on the list.
2.2 THE matching SHALL run in the visitor's browser. Pasted text SHALL NOT be sent anywhere, stored or logged; only the ids of the services the visitor leaves checked are submitted. A test SHALL fail if the paste box's content is read by any request code.
2.3 FOR code THE system SHALL use the copied Resurrect engine's detection (host, path, auth style, SDK imports). FOR package.json and requirements.txt IT SHALL match package names against the registry's SDK patterns, and SHALL say which entries have SDK patterns (2 today), so the visitor knows the limit.
2.4 THE visitor SHALL always be able to uncheck a match and check others by hand. The page SHALL show why each service was matched (the line or package).
2.5 WHEN nothing matches THEN THE page SHALL say "No watched service was found", and SHALL NOT say the code is safe, because only listed services are watched.

## Requirement 3: Accounts without passwords

**User story:** As a subscriber, I want to sign in with my email only, so that I have no password to keep.

3.1 SUBMITTING the watch list with an email address SHALL create a pending subscription and send one confirmation email. Nothing is watched, and no alert is sent, until the link in that email is opened (double opt-in).
3.2 THE confirmation link SHALL be single-use and expire (proposed: 48 hours). An expired or used link SHALL say so and offer a new one. THE record of consent SHALL hold the address, the confirmation time and the list as confirmed.
3.3 A subscriber SHALL sign in by asking for a sign-in link by email. THE link SHALL be single-use and short-lived (proposed: 15 minutes) and SHALL open a session. THE answer to "send me a link" SHALL be the same whether or not the address is known, so addresses cannot be probed.
3.4 THERE SHALL be no password, and no password field anywhere. Tokens SHALL be random, long, stored only as hashes, and never logged. THE session cookie SHALL be HttpOnly, Secure and SameSite=Lax, and SHALL expire (proposed: 30 days).
3.5 A signed-in subscriber SHALL be able to add and remove services, see what was sent to them (date, service, change), and delete the account with all its data in one confirmed action.
3.6 A visitor who submits an already-confirmed address SHALL receive a sign-in link and not a second confirmation, and the list SHALL NOT be changed without sign-in.

## Requirement 4: Alerts

**User story:** As a subscriber, I want one clear email when something I use is ending or its date changes, so that I can act before it is switched off.

4.1 THE system SHALL create an alert only from a recorded change event in the registry (D1). THE system SHALL NOT create an alert from a guess, from a changed web page, or from any text it generated.
4.2 THESE changes SHALL cause alerts: a new service whose status is scheduled or moved; a service whose status changes (for example moved to scheduled, scheduled to ended); a new or changed end date; a source link that moved to a new address. A new service that is already ended causes one "already ended" notice to subscribers who watch it.
4.3 Each alert SHALL show: the service name; what changed in words and numbers (old date and new date, old status and new status) taken from the recorded event; the status word and date as the registry has them; the dated source link with the date it was read; the quote from the notice; the days left when there is a future end date; and the replacement block of requirement 5.
4.4 THE system SHALL send each change event to each subscriber who watches that service at most once, even if a job runs twice, retries, or is interrupted. A test SHALL fail on a duplicate.
4.5 Several events for one subscriber on the same day SHALL be combined into one email.
4.6 WHEN a service has a future end date, THE system SHALL send reminders at fixed days before it (D2: 30 and 7 proposed), using only the recorded date. A date that has passed SHALL NOT produce a "ends in 0 days" reminder; it SHALL be flagged to the maintainer to review (requirement 9.5).
4.7 THE system SHALL never state a reason for a shutdown beyond what the recorded summary says, and SHALL NOT state a date that has no recorded source.
4.8 No alert SHALL contain a tracking pixel or a tracked link. The only links are the source link, the Scriptsold and FoxAPIs links, and the account links.

## Requirement 5: The FoxAPIs replacement in an alert

**User story:** As a developer, I want to see a replacement when one exists, so that I can move at once.

5.1 WHEN the service has a mapping in the copied registry and a page at https://scriptsold.com/dead/<id>/, THE alert SHALL show "FoxAPIs has a matching endpoint" with the link to that page and the link to the free key, https://foxapis.com/signup?from=scriptsold (D9). No `return` parameter is added: FoxAPIs's return allowlist covers scriptsold.com only.
5.2 WHEN the mapping carries `verification` (today only Alexa), THE alert SHALL say the replacement is unverified and why, with the same note the page shows, and SHALL NOT call it a working replacement.
5.3 WHEN the service has no mapping, THE alert SHALL say "No FoxAPIs equivalent is known" and SHALL show no FoxAPIs link. A service added later has no scriptsold.com page, so its alert SHALL show no replacement block unless the maintainer has recorded a URL for it (see 8.4).
5.4 THE alert SHALL NOT name an endpoint, a price or a performance figure. The pricing and the details are on the linked pages.

## Requirement 6: Unsubscribing

**User story:** As a recipient, I want to stop the emails with one click, so that I am never stuck.

6.1 EVERY email except the confirmation and the sign-in email SHALL carry an unsubscribe link, and the headers `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). The confirmation and sign-in emails SHALL carry a "this was not me" link that discards the pending request.
6.2 THE link SHALL unsubscribe the address from everything on the first request, with no sign-in and no second page to click through (D5). THE answer page SHALL say what happened and offer one button to undo it.
6.3 AN unsubscribed address SHALL be added to a suppression list. No email except a reply to a new, explicit request by that address SHALL be sent to it. Resubscribing SHALL need a new double opt-in.
6.4 EVERY alert SHALL also carry a link to stop watching only the service in that alert.
6.5 Hard bounces and spam complaints reported by SES SHALL suppress the address in the same way (requirement 10.6).

## Requirement 7: The registry and its integrity

**User story:** As the maintainer, I want the data to be checked by tests, so that no alert rests on an invented fact.

7.1 THE registry SHALL start as a copy of scriptsold/data/registry.json, taken once, with the copy date and the source commit recorded in the file. It SHALL then be edited only in this project.
7.2 EVERY entry SHALL have: an id, a name, a status (ended, scheduled or moved), an `https` source url, a `read_on` date, and a summary. An entry with status ended or scheduled SHALL have an ISO date. An entry with status moved SHALL have none. A new entry SHALL also have a verbatim `quote` from the notice (D4).
7.3 A test SHALL fail on any entry that breaks 7.2, on a duplicate id, on a source that is not https, on a date that is not a real calendar date, and on a status that the quote or summary does not support in the obvious way (for example "ended" with a future date).
7.4 AN entry SHALL change status to ended only through a maintainer edit that cites a notice saying so. Neither a passed date nor a failed re-check SHALL change it.
7.5 EVERY change to the registry SHALL be recorded as a change event with the old value, the new value, the source and the date (requirement 4).
7.6 THE site SHALL show, for each service, the date its source was last re-checked and the result (requirement 9).

## Requirement 8: Adding and changing entries

**User story:** As the maintainer, I want a safe way to add an entry with its source, so that coverage grows without mistakes.

8.1 THERE SHALL be a command (proposed: `npm run entry:add`) that asks for the fields in 7.2, refuses to continue without a source url, a read date and, for a new entry, a quote, and writes the entry to the registry file in the standard format (D3).
8.2 THERE SHALL be a command to change an existing entry's status or date that records the new notice (url, read date, quote) and produces the change event.
8.3 THE command SHALL refuse a source url that does not answer with a 2xx or redirect to a page that does, unless the maintainer overrides it with a typed reason that is stored. It SHALL show the quote next to the fetched page text so the maintainer can see the claim is there.
8.4 FOR a new entry THE maintainer MAY record a replacement URL and a one-line reason. Without one, requirement 5.3 applies.
8.5 THE detection data for a new entry (`hosts`, path patterns, SDK patterns) is optional. An entry without it can be watched by checking it in the list, and cannot be found in pasted code; the list SHALL say so.
8.6 THE change SHALL reach production by the normal deploy (D3). THE deploy SHALL sync the registry file into D1 and create the change events, once each.

## Requirement 9: The monthly source re-check

**User story:** As the maintainer, I want every source looked at once a month, so that a moved or changed notice does not go unseen.

9.1 ONCE a month a Cron Trigger SHALL fetch each service's source url and record: the time, the HTTP status, the final url after redirects, and a hash of the page's readable text.
9.2 THE result SHALL be one of: unchanged; changed (the text hash differs from the last check); moved (the final url is a different page); unreachable; blocked (the site refuses automated requests, which is not the same as dead); dead (404 or 410). The same classes as scriptsold's link checker apply.
9.3 THE re-check SHALL NOT change a status or a date and SHALL NOT create an alert for subscribers (D1). A result other than "unchanged" SHALL be sent to the maintainer in one email with the service, the old and new result and the link, so the maintainer reads the page and decides.
9.4 THE job SHALL stay inside the platform limits: at most one request per source per run, redirects counted, work split across invocations when the number of sources would pass 50 subrequests, and it SHALL resume where it stopped. It SHALL identify itself with a fixed User-Agent that names Sunset Watch and gives a contact address, and SHALL honour a 429 or Retry-After by skipping that source until the next run.
9.5 THE job SHALL also list for the maintainer every scheduled entry whose date has passed, and every entry not re-checked for more than 45 days.
9.6 THE job's own failure SHALL be visible: the maintainer SHALL get an email if a run did not finish.

## Requirement 10: Sending email through Amazon SES

**User story:** As the maintainer, I want mail to go out reliably and never lose or repeat a message, without exposing credentials.

10.1 ALL mail SHALL be sent from hello@scriptsold.com through the SES HTTPS API, with requests signed in the Worker. No SMTP and no runtime dependency is needed for that (to be verified in the design stage).
10.2 THE credentials SHALL exist only as Worker secrets and, for local tests, as fakes. They SHALL NOT be in the repository, in logs, in error messages, or in this spec. A test SHALL fail if a log line or an error contains the secret or any request header.
10.3 THE system SHALL queue each email in D1 (an outbox with a unique key per recipient and event), send in batches that fit the limits (50 subrequests per invocation, so at most a few dozen sends per run, D1 queries included), mark each as sent, failed or suppressed, retry transient failures a limited number of times, and never send the same outbox row twice.
10.4 A daily send cap (proposed: 200; the SES sandbox status is unconfirmed, so the cap stays, and it is set from the account's real quota once that is known) SHALL stop sending when reached and leave the rest queued for the next day. The maintainer SHALL be told when the cap is reached.
10.5 IF SES refuses a message because the account is in the sandbox or the recipient is not verified, THEN THE outbox row SHALL be marked failed with that reason, and the page SHALL NOT tell the visitor an email was sent. The maintainer SHALL see the failure.
10.6 SES bounce and complaint notifications SHALL be received and the address suppressed (mechanism in the design stage; the account-level suppression list is a candidate).
10.7 EVERY email SHALL have a plain-text part and an HTML part, the same words in both, no remote images, a visible sender name and address, and the footer from requirement 11.4.

## Requirement 11: Privacy and abuse

**User story:** As a visitor, I want to know what is kept, and I do not want my address used to spam someone else.

11.1 THE system SHALL store only: the email address, the confirmed watch list, consent and sign-in times, the outbox and the tokens (hashed). It SHALL NOT store pasted code, IP addresses, or user agents. Rate limiting SHALL use a short-lived counter and not a log of addresses.
11.2 UNCONFIRMED subscriptions SHALL be deleted after 7 days (proposed). Sent outbox rows SHALL keep the service, event and time but SHALL be deleted with the account.
11.3 THE form SHALL be limited per address (proposed: 3 confirmation or sign-in emails per address per 24 hours) and per network address (proposed: 10 per hour), with a global cap, so that the form cannot be used to mail strangers or to run up the SES bill. A bot check is not added at first (D10); the limits above are the only guard.
11.4 EVERY email footer SHALL say who sent it and why ("you asked to be told about the services you chose"), carry the unsubscribe link, and link the privacy page. THE footer SHALL carry the owner's postal address: Naka-ku Hatta Kita-cho 10-31-16-410, Sakai City, Osaka 599-8262, JAPAN.
11.5 THE site SHALL have a privacy page that states exactly what 11.1 and 11.2 say, in plain words.
11.6 NO cookies SHALL be set except the session cookie of a signed-in subscriber. No analytics script and no third-party request SHALL be made by any page.

## Requirement 12: Pages, copy and accessibility

12.1 PAGES: home (tagline, how it works, coverage counts, the watch form), the paste check, confirmation result, sign-in, manage, unsubscribe, privacy, a 404 that answers HTTP 404, and a page per service at /service/<id> showing status, date, summary, quote, source link with read date, last re-check, and the replacement block. EVERY page carries the disclaimer in the footer.
12.2 EVERY control and link SHALL have a tooltip (`title`) and an accessible name (`aria-label`) that contains its visible text. A test SHALL fail otherwise.
12.3 EVERY page SHALL have `lang`, a title, a viewport tag, a skip link as the first focusable element, one `<main>`, a visible focus outline, and light and dark themes. Reduced motion SHALL be respected.
12.4 EVERY page SHALL be usable at 390 px and 1200 px wide with no sideways scrolling at 390 px (measured in a real browser, as scriptsold's layout harness does) and with text contrast of 4.5:1 or more, computed by a test.
12.5 THE copy SHALL be plain, a little spooky where it helps (tombstone, "dying"), and never joke about real people or companies. It SHALL NOT state performance figures, prices, or how many people use it.
12.6 EVERY form error SHALL say what is wrong and how to fix it, next to the field, and be announced to screen readers.

## Requirement 13: Hosting and deploy

13.1 THE project SHALL be a separate Cloudflare project with a Worker and a D1 database, on the free tier, in the same Cloudflare account as scriptsold, answering at https://watch.scriptsold.com. The quotas in the facts section are per account and shared with every other project in it (D8). THE project SHALL use one Cron Trigger. (The design stage settles Pages against a Worker with static assets, because Pages Functions have no scheduled handler.)
13.2 NO paid feature SHALL be required. IF a quota is reached THEN the site SHALL degrade by refusing new sign-ups with a plain message, and SHALL keep sending alerts that are queued.
13.3 THE database schema SHALL be built by numbered migration files, applied by a command, and tested against a local database.
13.4 `npm run deploy` SHALL run the tests, apply migrations, build, and deploy. It SHALL NOT log in, create an account or token, attach the domain or touch DNS: those are the owner's steps. THE agent SHALL deploy only when asked.
13.5 SECRETS SHALL be set with `wrangler secret put` by the owner. The agent SHALL NOT read the credentials file or print any secret (D7).

## Requirement 14: Tests and evidence

14.1 `npm test` (node --test) SHALL cover every requirement above, with no network access and no real email: SES is replaced by a fake that records requests, D1 by a local database or an in-memory fake with the same interface.
14.2 PROPERTY-style tests with a seeded generator SHALL cover: alert generation is idempotent; no subscriber receives an event twice; a token works once; every alert contains a source link and a read date; no alert is created without a recorded event; the suppression list always wins.
14.3 THE registry tests of requirement 7 SHALL run on the copied registry and on every added entry.
14.4 A written record SHALL separate what a test asserts, what was run live (first real email, first confirmation, the monthly job run by hand), and what was not checked, as in scriptsold's docs/accessibility.md.
14.5 Live checks need the owner: a real send needs SES out of the sandbox, and the first send SHALL go to the owner's own address.

## Out of scope

- Uptime or status monitoring (the opposite of the tagline).
- Finding new announcements automatically on the web. The monthly re-check watches known sources only, and a person decides what an alert says.
- SMS, Slack, webhooks, RSS, or any channel except email. Paid plans, teams, billing.
- Scanning a repository or a GitHub integration. Anything that needs a token for the visitor's accounts.
- Languages other than English.
- Changing the scriptsold repository or its pages, or its registry after the copy.

## Decisions for you (answer in one line each; recommendations in bold)

- **D1. Where alerts come from.** **Only from maintainer-approved registry changes. The monthly re-check flags a source that changed, moved or died, and emails the maintainer; it never alerts subscribers and never edits a date.** The alternative, reading dates out of pages automatically, would sometimes be wrong, and the first wrong date would break "never invent a date".
- **D2. Reminders.** **Yes: one at 30 days and one at 7 days before a sourced end date, nothing for a passed date.** The numbers are proposals.
- **D3. How entries are added.** **A validated JSON file plus a command (`npm run entry:add`), committed to the project's own git and deployed. No admin page.** An admin page would need its own sign-in, its own attack surface and more tests. Cost: every added entry needs a deploy, which is acceptable for one maintainer.
- **D4. A verbatim quote for every new entry.** **Yes, required, shown in the alert and on the service page.** The existing 22 entries have none; they get a summary and source only, which the page says.
- **D5. Unsubscribe behaviour.** **The link unsubscribes on the first request, then offers Undo, plus the RFC 8058 one-click header.** Risk: an email scanner that opens links can unsubscribe someone by accident; Undo and re-subscribing limit the harm. The alternative, a confirm page, is two clicks.
- **D6. Project folder and steering.** **C:\Users\ritekit\sunset-watch, its own git repository with no remote until you say so, its own .kiro/steering holding the carried-over rules above.** Please confirm the folder name and whether the carried-over rules are right.
- **D7. SES credentials.** **A dedicated IAM user that may only send as hello@scriptsold.com, its keys set by you as Worker secrets. Not the sonic-spotter-hq credentials.** A Worker secret that leaks should not expose another project's AWS access. I will not open that .env file; please tell me the SES region and whether the account is out of the sandbox.
- **D8. Cloudflare account.** **The same account as scriptsold, if its other Workers leave room: the account's 5 Cron Triggers and 100,000 daily Worker requests are shared.** Tell me how many Cron Triggers that account already uses, or choose a separate account.
- **D9. FoxAPIs link.** **https://foxapis.com/trial, with no attribution parameter.** If FoxAPIs wants one (scriptsold uses `from=scriptsold`), tell me the exact value.
- **D10. Extras.** (a) **A "request a service" form that only stores the service name and a URL you can read, no email required.** (b) A bot check such as Cloudflare Turnstile on the forms: **not at first; add it if abuse shows up.** (c) A "maintainer" email address for review digests and failures: please give it.

## Open questions (facts I do not have)

1. SES: the region, whether the account is in production or the sandbox, whether DKIM passes for scriptsold.com, and whether a DMARC record exists. Until the sandbox is lifted, only verified addresses get any mail, including the confirmation email, so no one else can sign up.
2. Does hello@scriptsold.com receive mail, and where does it go? Replies to alerts will land there.
3. Who is the maintainer address for digests and failure notices?
4. Is the owner content for the 22 starting entries to have no verbatim quote (D4)?
5. How many Cron Triggers and Workers does the Cloudflare account already use (D8)?
6. Is a postal address needed in the footer? That depends on how the owner classes these emails; this spec does not give legal advice.
7. Should the project be pushed to a GitHub repository, and under which name?

## Approved decisions (2026-11-30)

- **D1 to D5:** approved as recommended. Alerts only from maintainer-approved registry changes; reminders at 30 and 7 days; entries added by validated JSON plus a command, no admin page; a verbatim quote for every new entry; the unsubscribe link acts on the first request, with Undo and the RFC 8058 header.
- **D6:** own git repository, plus a private GitHub repository OsakaSaul/sunset-watch, created with gh, so the work is backed up. The carried-over steering rules apply.
- **D7:** a dedicated send-only SES credential, set by the owner as two Worker secrets named `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` once the Worker exists. The agent never opens C:\Users\ritekit\sonic-spotter-hq\.env.
- **D8:** the same Cloudflare account as scriptsold.
- **D9:** the FoxAPIs link is https://foxapis.com/signup?from=scriptsold, with no `return` parameter.
- **D10:** the "request a service" form: yes. A bot check: not at first. Maintainer address: hello@scriptsold.com.

## Facts given by the owner (2026-11-30), not checked by the agent

- SES region: us-east-2. The account already sends real mail for the owner's other domains, but its sandbox status is treated as unconfirmed, and the daily cap stays.
- DKIM passes for scriptsold.com. The custom MAIL FROM domain is bounce.scriptsold.com. A DMARC record with p=none was added on 2026-11-30.
- Mail to hello@scriptsold.com goes through Cloudflare Email Routing to the owner's inbox and CRM, so replies to alerts and maintainer mail arrive there.
- The footer needs the owner's postal address (now in requirement 11.4).
- The design is for one Cron Trigger. The count of cron triggers already in the account is in the design's facts.

## Amendments of 2026-12-01 (owner decisions after the first live week)

R1.2a THE home page SHALL NOT ask for an email address in the page itself. A "Sign up" button in the header of every page SHALL open a small dialog with one email field; services MAY be ticked before signing up and are then confirmed with the address, and otherwise are chosen on /manage after confirming. (Amends 1.2 and 3.1: a sign-up with no services is valid.)

R3.3a A "Sign in" button in the header of every page SHALL open a small dialog with one email field. THE link SHALL open /manage. WHEN the address has no active account THE system SHALL send a sign-up link instead; the answer on screen SHALL be the same in every case. Signed in, the header SHALL show the address and "Sign out". (Amends 3.3 and 3.6.)

R12.1a THE design SHALL be dense and quiet: a neutral page, one sans face and one mono face for dates, colour only for status (ended red, scheduled amber, moved blue), no gradients, no emoji, no glow, no large hero. THE home page SHALL show one line, the counts, the search-or-paste field and one table row per service (checkbox, name, status dot and date, "More"), with all rows in about one screen at 1440x900. "More" SHALL open the details, source and replacement. THE same row style SHALL be used on /manage and /calendar. (Amends 12.1.)

R10.4a Sign-up, sign-in and confirmation emails SHALL be sent at the moment of the click; the cron is used for alerts, digests and retries.
