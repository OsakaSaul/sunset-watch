# dead-api-guard

**Stop your AI from writing code against dead APIs.**

Coding assistants write calls from memory, and memory includes APIs that were shut down. `dead-api-guard` gives your assistant a tool, `check_api`, that answers one question before the code is written: is this API dead, deprecated or unlisted, when does it end, where is the official notice, and what replaces it. It also ships a pre-commit hook that catches the same calls in the files you are about to commit.

Every entry is sourced from official notices, with the link and the date it was read. Where FoxAPIs has an equivalent endpoint, the answer links to it on foxapis.com.

No dependencies. No network requests. Nothing you type is stored or logged.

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

The server runs with `npx`, on Node 20 or later.

### Claude Code

```
claude mcp add dead-api-guard -- npx -y dead-api-guard mcp
```

### Cursor

Add to `.cursor/mcp.json` in your project, or `~/.cursor/mcp.json` for every project:

```json
{
  "mcpServers": {
    "dead-api-guard": { "command": "npx", "args": ["-y", "dead-api-guard", "mcp"] }
  }
}
```

### Kiro

Add to `.kiro/settings/mcp.json` in your workspace, or `~/.kiro/settings/mcp.json` for every workspace:

```json
{
  "mcpServers": {
    "dead-api-guard": { "command": "npx", "args": ["-y", "dead-api-guard", "mcp"] }
  }
}
```

### VS Code

Add to `.vscode/mcp.json` in your workspace:

```json
{
  "servers": {
    "dead-api-guard": { "type": "stdio", "command": "npx", "args": ["-y", "dead-api-guard", "mcp"] }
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
npx dead-api-guard init            # warn only
npx dead-api-guard init --strict   # block the commit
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

By default it only warns and the commit goes ahead. With `--strict` it exits with status 1 and the commit is blocked. A line that contains `dead-api-guard-ignore` is skipped. `init` never overwrites a pre-commit hook it did not write; it prints the line to add by hand.

Other commands:

```
npx dead-api-guard check "pip install proxycurl"
npx dead-api-guard scan src/app.py src/old.py
```

## Where the data comes from

One registry, the Sunset Watch registry (`data/registry.json` in the Sunset Watch repository). This package carries a copy made when it is built, never a second maintained list. The same registry drives the shutdown calendar at https://watch.scriptsold.com/calendar/.

Each entry has a source link and the date it was read. An entry marked official points to the vendor's own page. A moved service is never called shut down. The FoxAPIs links come from a list that was checked for HTTP 200 on the date recorded in it.

Not affiliated with, endorsed by or sponsored by the services named here.

## Status

Pre-release (0.1.0). It runs from a packed tarball: `npx -y --package=./dead-api-guard-0.1.0.tgz dead-api-guard mcp`. Publishing to npm is the maintainer's step; until then, in the commands above, use `npx -y --package=<path to the tarball> dead-api-guard` where they say `npx -y dead-api-guard`.
