# Scriptsold Fix-it pull requests (row 5965, plan Phase 4A): DORMANT

Hard rule: Scriptsold never changes code silently. Every change is a pull request that the repository's owner reads and
merges. Scriptsold never merges, never pushes to the default branch, never reopens a pull request.

Status: code and tests shipped, **off**. Nothing runs until the steps under "Turning it on" are done. While off:
`/github/fixit/webhook` answers 503, `POST /projects/api/projects/<id>/fixit` answers 404, and the projects page shows
no Fix-it button.

## How it works

Two keys, both from the owner, before anything is written:

1. **Enable Fix-it** on scriptsold.com/projects for that repository (signed in; sets `projects.fixit_enabled`). The button
   then opens GitHub in a new tab to install the Fix-it App.
2. **Installing the Scriptsold Fix-it App** on that repository. This is the second, separate permission request: a
   different GitHub App from the read-only Scriptsold App, asking for Contents write and Pull requests write (plus
   Metadata read). GitHub's own install page lets the owner pick only that repository.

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
permissions above. `docs/github-fixit-app-manifest.json` has them.

Code: `src/lib/fixit.js` (plan, PR text), `src/lib/fixit-github.js` (GitHub writes), `src/api/fixit.js` (webhook, run,
switch), `migrations/0007_fixit.sql`. Tests: `tests/fixit.test.js` (fake GitHub; every request checked).
Dry run: `node C:\Users\ritekit\cc-proof\r5965\dryrun.mjs <repo> <clone> <out>` writes `pr-body.md` and `diff.patch`.

## Turning it on (Saul; nothing here is done yet)

1. Create the second App: GitHub, signed in as OsakaSaul, https://github.com/settings/apps/new, with the settings in
   `docs/github-fixit-app-manifest.json` (name "Scriptsold Fix-it", webhook https://scriptsold.com/github/fixit/webhook,
   Contents write, Metadata read, Pull requests write, Checks read, Actions read; events Push, Pull request and Check
   suite). Claude Code does not create the
   App or its keys: they are credentials on your account.
2. Put its values in the Worker (`npx wrangler secret put ...` in this repo): `FIXIT_APP_ID`, `FIXIT_APP_PRIVATE_KEY`
   (the .pem GitHub gives), `FIXIT_APP_WEBHOOK_SECRET` (the one you typed in step 1). Var `FIXIT_APP_SLUG` = the App's
   address name (for example `scriptsold-fix-it`).
3. Turn it on: var `FIXIT_ENABLED` = `1` in wrangler.toml, then `npm run deploy`.
4. First test: on scriptsold.com/projects, save `OsakaSaul/scriptsold-action-test`, press Enable Fix-it, install the
   App on that repository only, then push a commit that touches `src/enrich.py` to its default branch. Expect one pull
   request from `scriptsold/fix-proxycurl`.

To turn it off again: `FIXIT_ENABLED` = `0` and deploy. Open pull requests stay until their owners close them.
