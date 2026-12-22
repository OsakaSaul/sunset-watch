# Sunset Watch by Scriptsold

Email alerts when an API you use announces its shutdown, a new end date or a move. You choose the services (or paste your code and let your browser find them), confirm your address once, and get one email per change, with the source and the replacement if one is known.

Not affiliated with, endorsed by or sponsored by the services named here.

[![checked by Sunset Watch](https://watch.scriptsold.com/badge/OsakaSaul/sunset-watch.svg)](https://watch.scriptsold.com/calendar/)

## Status

<!-- deploy-status:start -->
Status: live at https://watch.scriptsold.com since 2026-11-30 with email sending off (no Amazon SES credential yet: every email waits in the queue). The API Sunset Calendar is live at https://watch.scriptsold.com/calendar/ (list, one page per announced shutdown, iCal and RSS feeds). The Dead-API Guard (an MCP server and a pre-commit hook, in `guard/`) installs straight from GitHub: `npx -y github:OsakaSaul/sunset-watch mcp`. Install steps for Claude Code, Cursor, Kiro and VS Code are in [guard/README.md](guard/README.md), with the README badge. What is left for the owner is in [docs/owner-steps.md](docs/owner-steps.md); what was measured and what was not run is in [docs/run-log.md](docs/run-log.md).
<!-- deploy-status:end -->

## What is in it

- A Cloudflare Worker with static assets (`public/`), one D1 database and one cron trigger (`*/5 * * * *`). Email goes through Amazon SES (region us-east-2) with a hand-written SigV4 signer.
- The list of watched services is `data/registry.json`: every entry has a source link and the date it was read. A person reads the notice and adds the entry with `npm run entry`. Alerts are made only from recorded changes to that list. A re-check of the source pages once a month only tells the maintainer to look.
- Plain JavaScript, no runtime or development dependencies, Node 22.

## MCP server for coding agents (row 5905)

`https://scriptsold.com/mcp` (also on watch.scriptsold.com/mcp): a remote MCP server, Streamable HTTP, stateless, free, no key,
300 tool calls an hour per network address. Code in `src/api/mcp.js`, tests in `tests/mcp-remote.test.js`, registry entry in
`mcp/server.json` (io.github.OsakaSaul/scriptsold).

| Tool | What it does |
| --- | --- |
| api_status | URL, host, endpoint path, SDK import, package or API name in; status (ended, scheduled, moved, deprecated), date and the vendor's notice out. Not listed is not proof it works. |
| get_replacement | The options for a listed API (FoxAPIs with a free trial key, the vendor's successor, other vendors, open source), with fields covered, fields it cannot fill and the effort. |
| rewrite_call | A code snippet in; the replacement call in JavaScript, Python or curl out. Reads only the snippet sent; nothing is run or stored. |
| scan_dependencies | One dependency file's text in; end-of-life runtimes, deprecated packages and packages a major version behind out (40 lookups a call). |
| watch | An email address and API ids in; the same double opt-in as the Watch this button. |
| scan_repository | A public GitHub repository or GitLab project address in (row 6032), or a Bitbucket or Azure DevOps repository (row 6046); the saved-project check on its default branch: dead APIs with file and line, runtimes, deprecated packages (15 lookups a call), one risk score. 30 an hour per network address. |
| scan_sbom | A CycloneDX or SPDX JSON SBOM as text (row 6042); every component through the scan_dependencies checks (end of life, deprecated with the named replacement, a major behind, known vulnerabilities with KEV first), one risk score, the format and component count. |
| vendor_health | A vendor's domain (row 6047): healthy, watch or at risk from public filings and company signals (layoffs, funding gone quiet, executive departures, an acquisition, a silent changelog, the domain registration ending within 30 days), each sign dated with its record link, and the graveyard's named replacement. Answered from the weekly per-vendor lookup; a miss makes one new lookup inside a daily cap. Signals, not an announcement. |
| upgrade_impact | A package (npm or PyPI) or runtime (Node.js or Python), the version used and the one to move to, and a public repository or the files themselves (row 6257); which of the breaking changes its maintainers published for the versions crossed touch this code, with file and line, what to write instead, the estimate and the tested recipe. One of three answers: places to change, nothing we know of breaks here (only with a complete record of every version crossed and the whole repository read), or we cannot tell (with the maintainers' notes). Records in `src/lib/upgrade-breaks.js`; also `GET /api/upgrade-impact` and the page scriptsold.com/scan/upgrade/. |

Add it to Claude Code: `claude mcp add --transport http scriptsold https://scriptsold.com/mcp`

## Commands

| Command | What it does |
|---|---|
| `npm test` | All tests (offline). |
| `npm run build` | Writes `src/generated/registry.js`, `public/registry.json` and every page. |
| `npm run entry -- add ...` / `update <id> ...` / `check` | Add or update a service; see the top of `scripts/entry.mjs`. |
| `npm run deploy` | Tests, build, migrations, deploy and GET-only checks. Needs the steps in `docs/owner-steps.md` first. |
| `npm run pack:guard` | Packs the Dead-API Guard from the repository into `dist/dead-api-guard-0.1.0.tgz`. See `guard/README.md`. |
| `node scripts/indexnow.mjs --site https://watch.scriptsold.com [--dry-run]` | Sends new or changed pages to IndexNow (the deploy script does this for the production address). |
| `node scripts/layout-harness.mjs --run` | Layout check in headless Edge at 390 and 1200 px, both colour schemes. |

## Where things are

```
.kiro/specs/sunset-watch/   requirements, design, tasks
data/registry.json          the watched services
migrations/                 D1 schema
src/                        Worker: api/, jobs/, lib/, emails/
public/                     static site (pages are generated by scripts/site-pages.mjs)
scripts/                    build, entry, deploy, layout harness
tests/                      node --test
docs/                       accessibility record, owner steps, run log
```

## What it stores

See the privacy page (`/privacy`). The page is built from the same table as the schema, and a test fails if they differ.
