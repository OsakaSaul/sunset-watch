# The Scriptsold plugin for ChatGPT and Codex: Is This API Dead?

Row 6823. The MCP address is `https://isitdead.scriptsold.com/mcp/plugin` (`src/api/plugin-mcp.js`), the public page is
`https://isitdead.scriptsold.com/plugin` (`src/api/plugin-page.js`), the upload package is `docs/plugin/plugin/`.

One job: before code is written against an API, an AI model, a package or a runtime, say whether it is dead or dying, since
or from when, where its owner says so and what to use instead; and check one file for the same.

## Rules for this address

- No plan, price, key or sign-up link in any answer. OpenAI's rules forbid selling plans or credits in a plugin.
- None of our own products among the replacements.
- A name that only resembles an entry never gets that entry's verdict. It is listed under `similar_entries`, with what
  happened to it.
- Our code logs and stores nothing: no names, no file, no user id. Files are read, never run. Registry answers are cached
  for a day. Cloudflare's own request records (time, address called, network address, software; never the body) are named
  on the privacy page, section "The Scriptsold plugin for AI assistants".
- Dead-API Guard (`guard/`) is a separate, free and open project without paid links. Nothing here touches it.

## The tools

| Tool | Job |
| --- | --- |
| `check_before_use` | Up to 20 names in, one verdict each out |
| `check_file` | One code or dependency file in, the dead and dying things in it out, with line numbers |
| `ending_soon` | What ends in the next days or months, for all vendors or one |

Left out on purpose, from our other MCP servers:

| Tool | Why not here |
| --- | --- |
| `watch` | Sends email and signs a person up. Not a lookup, and it needs an email address |
| `get_replacement`, `rewrite_call` | They offer our own trial key, which counts as selling. The assistant writes the code itself |
| `scan_repository` | Too heavy for one request on our hosting plan. Codex already has the files and can send them one by one |
| `scan_sbom`, `upgrade_impact` | Another job: audits and upgrades |
| `vendor_health`, `vendor_timeline`, `price_changes`, `forecast` | Another job: the company behind the API |

## Limits

A person is counted by the anonymous id ChatGPT sends (`_meta["openai/subject"]`): 200 calls an hour. That id can be made
up, so each network address also has a count, 10,000 an hour. A caller without the id shares 1,200 an hour with its network
address. The counts live in the memory of each Worker instance, so they are a brake, not an exact meter.

## Ten prompts, with and without

`node scripts/plugin-prompts.mjs` asks ten prompts twice and writes `prompt-runs.json`. `node scripts/plugin-prompts.mjs
cases` asks the eight review cases of the package once, with the plugin, and writes `case-runs.json`.

## Making the upload file

`node scripts/build-chatgpt-plugin.mjs` checks the package and writes the zip to `dist-plugin/` (not in git).
The steps on OpenAI's pages are in `STEPS.md`.
