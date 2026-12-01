# Dead-API Guard and API Sunset Calendar: requirements

Written 2026-11-30, from the owner's brief. Both parts live in the Sunset Watch repository and read the one registry, `data/registry.json`. There is no second copy of the registry: the guard package is assembled from the repository at pack time and its copy is never committed.

## Part A: Dead-API Guard

A.1 THE guard SHALL be an MCP server (stdio) with one tool, `check_api`, taking one string, `url_or_sdk_call`: a URL, a code line or snippet, an import line, a package name, or the name of a service.

A.2 THE tool SHALL return, for each match: `status` (`dead`, `deprecated`), the shutdown date when the registry has one, the link to the notice and the date it was read, whether that notice is the vendor's own, and the replacement. WHEN nothing matches THEN it SHALL return `unlisted` with the sentence that no announced shutdown is on record and that this is not a statement that the API is live. (The brief names three states, live, deprecated and dead. `live` is never returned, because the registry holds only services with a notice and cannot say an API is healthy.)

A.3 THE status words SHALL follow the registry: `ended` is `dead`; `scheduled` is `deprecated` (with the date, and a note when the date has passed); `moved` is `deprecated` with no date, and is never called dead.

A.4 WHERE the entry has a FoxAPIs equivalent THE replacement SHALL include the FoxAPIs endpoint and a link on foxapis.com. Links SHALL come from the checked list in `data/foxapis-links.json`. A mapped endpoint with no checked link SHALL show no link. No endpoint, parameter or field SHALL be invented.

A.5 WHERE the notice names a vendor replacement THE replacement SHALL show its name, link and note.

A.6 THE data SHALL come from `data/registry.json` only. A test SHALL fail if a second registry file exists in the package source, or if the package's registry differs from the repository's.

A.7 THE package SHALL be installable with `npx` and have no dependencies.

A.8 A pre-commit hook SHALL scan the staged content of staged files (not the working tree) for calls to dead or deprecated endpoints, SDK imports and dependency entries, and SHALL print for each finding: file and line, the service, status and date, the notice link, and the fix.

A.9 THE hook SHALL warn only by default (exit 0). WITH `--strict` it SHALL exit 1 on any finding and so block the commit. A line carrying `dead-api-guard-ignore` SHALL be skipped.

A.10 `npx dead-api-guard init` SHALL install the hook into the repository's hooks directory without overwriting a hook it did not write. It SHALL tell the user what it wrote.

A.11 THE README SHALL open with "Stop your AI from writing code against dead APIs." and give install steps for Claude Code, Cursor, Kiro and VS Code. The steps SHALL match each tool's own configuration format.

A.12 THE guard SHALL make no network request and write no file except the hook it was asked to install. It SHALL log nothing about the input it was given.

## Part B: API Sunset Calendar

B.1 A public page SHALL list every announced shutdown date from the registry: announced (scheduled) shutdowns soonest first, then shutdowns that already happened, most recent first.

B.2 AN iCal feed (`/calendar.ics`) and an RSS feed (`/feed.xml`) SHALL carry the announced shutdowns. Both SHALL be valid for their format and built deterministically from the registry.

B.3 EACH announced shutdown SHALL have one static page titled "<name> shuts down on <date>: what to do". THE page SHALL carry only facts from the registry: the notice and its read date, the date, what stops working, the replacement and the migration steps. A section with no data SHALL be left out, not filled.

B.4 AN entry with no official notice and no replacement SHALL get no page.

B.5 NO two pages SHALL share a sentence of body text. Headings and field labels are the same on every page; the text under them comes only from that entry's own data. A test SHALL compare every page with every other.

B.6 EVERY page SHALL have an "Add to calendar" link. A shutdown page SHALL also have one for its own date (`/calendar/<id>.ics`).

B.7 WHEN pages are added or changed THE deploy SHALL send IndexNow pings for those addresses, and only those. A ping SHALL be sent only for the production address. THE key SHALL NOT be printed or logged.

B.8 THE design SHALL be plain: system or serif fonts, no gradients, no emoji, no stock icons, no images. A test SHALL fail on any of them. It SHALL meet the same accessibility rules as the rest of the site (names and titles on every control, contrast of 4.5:1, 390 px and 1200 px layout).

B.9 USER-FACING copy SHALL NOT name AI models or data vendors. Facts are described as sourced from official notices.

## Data (both parts)

D.1 THE registry SHALL gain these optional fields, all checked by the integrity rules: `source.official` (true when the source is the vendor's own page), `breaks` (what stops working, strings), `steps` (migration steps, strings), `successor` (`name`, `url`, `note`).

D.2 EVERY new entry SHALL be added with `scripts/entry.mjs`, which fetches the source and refuses an entry whose quote is not in the page, or whose page cannot be read, unless an override reason is stored. No date or claim is written from memory.

## Rules carried over

R.1 Never print, log or commit key values. R.2 Every database insert logs its errors (done: `src/lib/db-log.js`). R.3 `git pull --rebase` before pushing; never force. R.4 The scriptsold repository and scriptsold.com are not touched.

## Amendments of 2026-12-01 (owner decisions)

E.1 THE repository is public. THE guard SHALL install without npm: `npx -y github:OsakaSaul/sunset-watch <command>` runs it, and the README and every install snippet use that address. (Replaces A.7's "installable with npx from npm".) The hook SHALL never block a commit in warn-only mode, not even when npx itself cannot run.

E.2 LUSHA V2 stays "deprecated" (registry status `scheduled`) after its date passed, with the entry's `status_note`: "retirement date 2026-11-30 passed; no shutdown confirmed by vendor". THE guard and the calendar page SHALL show the note, the status SHALL NOT become dead, the source SHALL still be re-checked monthly, and the daily maintainer check SHALL NOT report the passed date again while the note is there.

E.3 THE monthly re-check SHALL NOT judge an entry with a stored override (`source.override_reason`) by its scripted page: neither the quote nor a hash of the page text is compared. It SHALL still report the page going dead, moving, refusing or not answering.

E.4 A BADGE at `/badge/<owner>/<repo>.svg` SHALL show the result of scanning that public GitHub repository: "0 dead APIs" with "checked by Sunset Watch", or the count of dead APIs (and deprecated ones), or "not checked". A scan that cannot finish, or that hits a limit, SHALL show "not checked", never "0 dead APIs". THE repository name SHALL be validated before anything is fetched and the only address fetched SHALL be codeload.github.com. Results SHALL be cached for an hour. A `.deadapiguardignore` file at the top of the repository SHALL exclude the paths it lists.
