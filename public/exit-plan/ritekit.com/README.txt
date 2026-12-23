Scriptsold exit-plan evidence pack (scriptsold-exit-pack/1, version 0.3.0)
Project: ritekit.com (sample)
Dependencies checked: 2026-12-21T09:36:41.901Z
Pack generated: 2026-12-21T09:36:41.901Z

Evidence to support your own register of third-party providers and your exit planning (for example DORA Article 28(3) and 28(8), SOC 2 criterion CC9.2, ISO/IEC 27001:2022 Annex A 5.19 to 5.23). It is not a statement that you comply with any of them. Criticality is a suggestion: confirm it against your own critical or important functions. Owner, contract and test fields are left for you to fill in.

Files
  register.csv      the register: one line per API, service, package and runtime, with suggested criticality, status, end date, notice link and replacements
  register.json     the same register and the exit plans, for tools
  exit-plan.pdf     the report: risk score, top risks, critical items, tools to upgrade, an exit plan per critical item, everything checked, sources and hashes
  neglect-signs.csv signs that nobody looks after the site and code: old libraries, no updates, an API left on v1, stale mobile apps and browser extensions, job posts disappearing, each dated and linked
  tool-stack.csv    the outside tools its site and email records show, with flags and a switch plan (replace with, effort S/M/L, links)
  ai-search-findings.txt   AI-search readiness: each finding with the page, the line seen, why it matters (linked) and the fix; every check, passed or failed
  ai-search-organization.html   Organization JSON-LD built from your own home page (a suggestion: check it)
  manifest.json     SHA-256 of every file above and the hash chain that ends in the pack hash

How to check nothing was changed
  1. sha256sum register.csv register.json exit-plan.pdf README.txt (PowerShell: Get-FileHash <file>) and compare with "sha256" in manifest.json.
  2. The chain: genesis = SHA-256 of "<schema>|<generated_at>|<project>|<previous_pack>"; each link = SHA-256 of "<previous link>|<file name>|<file sha256>", in the order listed. The last link is the pack hash.
  3. Keep the pack hash with your records (for example in your ticket or audit log). A later pack can name it as previous_pack, so packs form one chain over time.

Sources: vendor notices, package registries, endoflife.date and OSV.dev, as linked on each line. Scriptsold, hello@scriptsold.com.
