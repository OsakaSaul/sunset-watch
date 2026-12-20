# Scriptsold Fix-it pull requests (row 5965, plan Phase 4A): ON since 2026-12-20 (row 6056)

Hard rule: Scriptsold never changes code silently. Every change is a pull request that the repository's owner reads and
merges. Scriptsold never merges, never pushes to the default branch, never reopens a pull request.

Status: **on** since 2026-12-20 18:20 JST (row 6056), on the one Scriptsold App (id 6306894; no second App).
`FIXIT_ENABLED` = `1` in wrangler.toml. The App has contents write, pull requests write, actions read, checks write and
metadata read, and the check_suite event; Saul accepted them on installation 195083869 at 17:44 JST, and the
github-app-status job read `fixit.token_granted` = true at 18:15 JST. It still opens a pull request only in a repository
whose owner pressed Enable Fix-it on scriptsold.com/projects. First real pull request through the App's installation
token: https://github.com/OsakaSaul/scriptsold-fixit-eol-test/pull/2 (author scriptsold[bot], Python 3.8 to 3.11; the
repair loop read its CI and commented instead of pushing, because the base commit fails the same way). While `FIXIT_ENABLED` is off: `/github/fixit/webhook`
answers 503, `POST /projects/api/projects/<id>/fixit` answers 404, and the projects page shows no Fix-it button.

## How it works

Two keys, both from the owner, before anything is written:

1. **Enable Fix-it** on scriptsold.com/projects for that repository (signed in; sets `projects.fixit_enabled`). The button
   then opens GitHub in a new tab to install the Scriptsold App there, if it is not installed yet.
2. **The Scriptsold GitHub App on that repository, with its write permissions accepted.** Row 6045: there is ONE App,
   `scriptsold` (id 6306894, created 2026-12-20 12:06 JST through scriptsold.com/github/setup). The check uses it with
   tokens cut down to reading (plus writing its check result); only Fix-it asks it for Contents write and Pull requests
   write, and only for a repository whose owner did step 1. GitHub shows the owner those permissions when installing,
   or asks them to accept the new permissions on an existing installation.

Then, on a push to the default branch:

- The changed code files (at most 10) are read in memory. Nothing is stored except one `fixit_prs` row per repository
  and API (branch, PR number, open/closed/merged).
- The rewrite engine (`src/lib/fixit-engine/`, copied from the scriptsold repo's Resurrect engine) replaces calls to one
  dead API. A file is changed only when every call to that API in it is rewritten in full; anything else stays as it is.
  `return <call>` keeps its return; a JavaScript call without `await` is never rewritten (the new call needs an async
  function); secret-looking values are never replaced in a pull request.
- `src/lib/fixit-github.js` creates branch `scriptsold/fix-<api>` from the default branch's head, writes the changed
  files on that branch, and opens one pull request. Every write passes `guardWrite()`, which refuses merges, the
  default branch, other branches, force updates and reopening.
- One open Scriptsold pull request per repository at a time. When the owner closes it without merging, the branch is
  deleted and that API is never proposed again in that repository (also when only GitHub remembers the closed PR).

Workflow files (row 6056): GitHub lets an App write under `.github/workflows/` only with the Workflows permission, which
Scriptsold does not ask for. Fix-it leaves those lines out of its commits and lists them in the pull request under
"Before you merge" for the owner to change on the branch; a plan that only touches workflow files (retired runner images)
opens no pull request.

The pull request says: what died and when (status, date, vendor notice link and when it was read), what changed (file,
line, parameters), values only the owner can fill (TODOs), fields the replacement cannot fill, how to test it, and the
effort estimate (row 5950 rules).

## Upgrade pull requests and the repair loop (row 6041)

When a push brings no dead-API pull request, Fix-it looks for one upgrade, in this order, and opens ONE pull request:

- **Runtime past end of life** (Node.js, Python). Pins read: `.nvmrc`, `.node-version`, `.python-version`, `engines.node`
  in package.json, `requires-python` in pyproject.toml, `node-version` / `python-version` in workflow files (scalars and
  `[a, b]` lists; `${{ }}` values are left alone), `FROM node:` / `FROM python:` in Dockerfiles (old Debian variants
  move to bookworm). Target: the LOWEST release line that is LTS (where the product has LTS) and supported for 180+ more
  days (`upgradeLine` in `src/lib/successor.js`). Then the removals on record for the lines crossed
  (`public/scan/breaking.js`): a deterministic rewrite where one exists (collections.abc, base64.encodebytes), else a
  `TODO(scriptsold)` comment above the line. Branch `scriptsold/fix-runtime-<product>`.
- **Retired GitHub runner image** (`runs-on` / `os:` ubuntu-18.04, ubuntu-20.04, windows-2019, macos-11, macos-12): moved
  to the image GitHub names. Branch `scriptsold/fix-runner-images`.
- **One package** (npm package.json pins, PyPI `==` pins in requirements files): to the lowest release of its newest
  major line that is not deprecated and has no known vulnerability on OSV.dev. Never when a lock file is in the
  repository (Fix-it cannot run the package manager).

The pull request body: why (end-of-life date and its source), what changed (file and line), rewrites and TODOs, the
breaking changes with release-notes links, the upgrade estimate (verdict, size and hours, files touched) and how to test.

**Repair loop** (`src/lib/fixit-repair.js`): on `check_suite` completed for a Fix-it branch, Scriptsold reads the check
runs of the branch's newest commit (Checks API). Failed, and the same check passed on the commit the pull request
started from: it reads the failing job's log and, for an error with one deterministic fix (distutils missing: add
setuptools; collections ABC import; base64.encodestring; a package needing a newer Node.js), commits that fix to the
same branch. At most **2** follow-up commits per pull request, counted in `fixit_prs.repairs` before writing; then, or
for any other error, one comment says what still fails (log lines, secrets removed) and nothing more is pushed.
Failing on the default branch too: one comment, nothing pushed. Migration `0010_fixit-upgrades.sql`.

The App needs, for this: **Checks read**, **Actions read** (job logs) and the **Check suite** event, on top of the
permissions above. Row 6045: the one Scriptsold App gets them (see "Turning it on"); the second-App manifest
`docs/github-fixit-app-manifest.json` was removed.

Code: `src/lib/fixit.js` (plan, PR text), `src/lib/fixit-github.js` (GitHub writes), `src/api/fixit.js` (webhook, run,
switch), `migrations/0007_fixit.sql`. Tests: `tests/fixit.test.js` (fake GitHub; every request checked).
Dry run: `node C:\Users\ritekit\cc-proof\r5965\dryrun.mjs <repo> <clone> <out>` writes `pr-body.md` and `diff.patch`.

## Turning it on (row 6045: one App, no second App, no new keys) - DONE 2026-12-20 (row 6056)

Fix-it runs on the Scriptsold App that already exists. Its id, key and webhook secret are the ones row 5958 stored
(D1 `github_app`, sealed), so nothing is copied and no secret is added. The code: `fixitEnv()` in
`src/lib/github-setup.js` gives Fix-it the App's settings while `FIXIT_ENABLED` = `1` and no `FIXIT_APP_*` secrets exist,
and `/github/webhook` hands Fix-it its events (push, pull_request closed, check_suite) as well as running the check.
`/github/fixit/webhook` and the `FIXIT_APP_*` secrets stay only for a separate App, which is not needed.

1. Add the permissions on GitHub (signed in as OsakaSaul): https://github.com/settings/apps/scriptsold/permissions
   - Repository permissions: **Contents** -> Read and write; **Pull requests** -> Read and write; **Actions** -> Read-only.
     Leave Checks (Read and write) and Metadata (Read-only) as they are.
   - Subscribe to events: tick **Check suite** (Push and Pull request stay ticked).
   - Press "Save changes" at the bottom.
2. Accept them on the installation: GitHub then asks the account that installed the App to accept the new permissions,
   on https://github.com/settings/installations/195083869 (the OsakaSaul installation, all repositories; "Review
   request", then Accept). Until then the installation keeps the old, read-only permissions and Fix-it gets no token.
   State on 2026-12-20 16:45 JST (github-app-status job, GET /app with the App's key): App and installation both have
   checks write, contents read, metadata read, pull_requests read; events push, pull_request. Missing for Fix-it:
   contents write, pull_requests write, actions read, the check_suite event.
3. Check: the `github-app-status` job (every 6 hours) records the App's permissions, the owner's installation and
   whether GitHub grants a Fix-it token: `npx wrangler d1 execute sunset-watch --remote --command "SELECT state_json
   FROM jobs WHERE name = 'github-app-status'"`. `fixit.token_granted` = true means Fix-it can write.
4. Turn it on: var `FIXIT_ENABLED` = `1` in wrangler.toml, then `npm run deploy`.
5. First test: on scriptsold.com/projects, save `OsakaSaul/scriptsold-action-test`, press Enable Fix-it, install the
   App on that repository only, then push a commit that touches `src/enrich.py` to its default branch. Expect one pull
   request from `scriptsold/fix-proxycurl`.

To turn it off again: `FIXIT_ENABLED` = `0` and deploy. Open pull requests stay until their owners close them.
