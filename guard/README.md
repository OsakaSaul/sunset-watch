# dead-api-guard

**Stop your AI from writing code against dead APIs.**

Coding assistants write calls from memory, and memory includes APIs that were shut down. `dead-api-guard` gives your assistant a tool, `check_api`, that answers one question before the code is written: is this API dead, deprecated or unlisted, when does it end, where is the official notice, and what replaces it. It also ships a pre-commit hook that catches the same calls in the files you are about to commit.

Every entry is sourced from official notices, with the link and the date it was read. Where FoxAPIs has an equivalent endpoint, the answer links to it on foxapis.com.

No dependencies. No network requests. Nothing you type is stored or logged.

[![checked by Sunset Watch](https://watch.scriptsold.com/badge/OsakaSaul/sunset-watch.svg)](https://watch.scriptsold.com/calendar/)

## What `check_api` returns

```
> check_api("https://nubela.co/proxycurl/api/v2/linkedin")

DEAD: Proxycurl is dead: it ended on 2025-07-04.
  Official notice: https://nubela.co/blog/goodbye-proxycurl/ (read 2026-11-23)
  Replacement:
    FoxAPIs POST /v1/enrich_person  https://foxapis.com/api/research/enrich_person/
    FoxAPIs free key: https://foxapis.com/signup?from=scriptsold
```

| Field | Meaning |
|---|---|
| `status` | `dead` (the notice says it ended), `deprecated` (an end date is announced, or the vendor announced a move and gave no end date), or `unlisted` |
| `shutdown_date` | The date from the notice, or null when none is published |
| `notice` | The link, the date it was read, and whether it is the vendor's own page |
| `replacement` | The FoxAPIs endpoint and link where one exists, and the vendor's own replacement when the notice names one |

`unlisted` means no shutdown is on record. It is not a statement that the API is live: only the services in the registry are known.

## Install

It installs straight from GitHub with `npx`. You need Node 20 or later and `git`. There is nothing to publish and no account to create. The first run downloads the repository (a few seconds); later runs use npm's cache.

### Claude Code

```
claude mcp add dead-api-guard -- npx -y github:OsakaSaul/sunset-watch mcp
```

### Cursor

Add to `.cursor/mcp.json` in your project, or `~/.cursor/mcp.json` for every project:

```json
{
  "mcpServers": {
    "dead-api-guard": { "command": "npx", "args": ["-y", "github:OsakaSaul/sunset-watch", "mcp"] }
  }
}
```

### Kiro

Add to `.kiro/settings/mcp.json` in your workspace, or `~/.kiro/settings/mcp.json` for every workspace:

```json
{
  "mcpServers": {
    "dead-api-guard": { "command": "npx", "args": ["-y", "github:OsakaSaul/sunset-watch", "mcp"] }
  }
}
```

### VS Code

Add to `.vscode/mcp.json` in your workspace:

```json
{
  "servers": {
    "dead-api-guard": { "type": "stdio", "command": "npx", "args": ["-y", "github:OsakaSaul/sunset-watch", "mcp"] }
  }
}
```

### Tell the assistant to use it

Add one line to your assistant's rules file (`CLAUDE.md`, `.cursor/rules`, a Kiro steering file, or `.github/copilot-instructions.md`):

```
Before writing code that calls a third-party API, call check_api with the URL or SDK call. Do not use an API it reports as dead. Use the replacement it gives, or say that none is known.
```

## The pre-commit hook

```
npx -y github:OsakaSaul/sunset-watch init            # warn only
npx -y github:OsakaSaul/sunset-watch init --strict   # block the commit
```

The hook scans the staged content of each staged file for calls to dead or deprecated APIs, SDK imports, and dependency entries in `package.json` and `requirements.txt`. For each finding it prints the file and line, the service, the status and date, the notice, and the fix.

```
dead-api-guard: 1 call to dead or deprecated APIs in 1 file

src/enrich.py:4  Proxycurl: DEAD (ended 2025-07-04)
    matched on: host nubela.co, path /proxycurl/api/v2/linkedin
    Official notice: https://nubela.co/blog/goodbye-proxycurl/ (read 2026-11-23)
    fix:
      FoxAPIs POST /v1/enrich_person  https://foxapis.com/api/research/enrich_person/
      FoxAPIs free key: https://foxapis.com/signup?from=scriptsold

Warning only; the commit goes ahead. Use --strict to block commits that contain these calls, or add "dead-api-guard-ignore" to a line you have checked.
```

By default it only warns and the commit goes ahead, even when `npx` itself cannot run (offline, say). With `--strict` it exits with status 1 and the commit is blocked. `init` never overwrites a pre-commit hook it did not write; it prints the line to add by hand.

To skip a line, put `dead-api-guard-ignore` on it. To skip whole files that name dead APIs on purpose (tests, fixtures, documentation), list them in `.deadapiguardignore` at the top of the repository, one pattern per line:

```
# a folder, a file, or a pattern; * stays inside one folder name, ** crosses folders
tests/fixtures/
docs/
*.md
```

Other commands:

```
npx -y github:OsakaSaul/sunset-watch check "pip install proxycurl"
npx -y github:OsakaSaul/sunset-watch scan src/app.py src/old.py
```

## The badge

Put this in your README to show that your repository was checked:

```
[![checked by Sunset Watch](https://watch.scriptsold.com/badge/OWNER/REPO.svg)](https://watch.scriptsold.com/calendar/)
```

Replace `OWNER/REPO` with your public GitHub repository. The badge reads `0 dead APIs` and `checked by Sunset Watch` when the scan finds no call to an API the registry lists as dead, `N dead APIs` when it does, and `not checked` when it could not look (the repository is private or missing, or too large). Deprecated APIs are shown too, for example `0 dead, 2 deprecated`. The scan reads the repository's default branch, honours `.deadapiguardignore` and `dead-api-guard-ignore`, and is repeated at most once an hour per repository. It only knows the services in the registry.

## Where the data comes from

One registry, the Sunset Watch registry (`data/registry.json` in the Sunset Watch repository). Everything here reads that file; there is no second list. The same registry drives the shutdown calendar at https://watch.scriptsold.com/calendar/.

Each entry has a source link and the date it was read. An entry marked official points to the vendor's own page. A moved service is never called shut down. The FoxAPIs links come from a list that was checked for HTTP 200 on the date recorded in it.

Not affiliated with, endorsed by or sponsored by the services named here.
