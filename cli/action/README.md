# Scriptsold dead API check

Fails the build when your code calls an API that has shut down or is about to, or runs on a runtime past its end of life. Each finding comes with the file and line, the vendor's dated notice, and replacement options on [scriptsold.com](https://scriptsold.com/scan/).

- **Pull request comment**: one comment, updated on every push, never duplicated.
- **Job summary**: the same table on the run page.
- **Code scanning**: findings show as alerts on the lines they come from (SARIF).

Your code is read on the runner and never sent anywhere. For the end-of-life and deprecation check, only package names, versions and runtime versions are sent to scriptsold.com.

## Use it

```yaml
# .github/workflows/scriptsold.yml
name: Dead API check
on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read
  pull-requests: write     # the PR comment
  security-events: write   # code scanning alerts

jobs:
  scriptsold:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: OsakaSaul/scriptsold-action@v0.1.5
        with:
          fail-on: scheduled   # kev | ended | scheduled | deprecated
          days: 90             # a scheduled end fails only within this many days
```

| Input | Default | What it does |
|---|---|---|
| `path` | `.` | Folder to scan. |
| `fail-on` | `scheduled` | `kev`: only vulnerabilities on CISA's Known Exploited Vulnerabilities list. `ended`: also APIs and runtimes that already ended. `scheduled`: also ones ending within `days`. `deprecated`: also deprecated packages, moved APIs and other known vulnerabilities. A KEV vulnerability fails at every level. |
| `days` | `90` | How close a scheduled end must be to fail the build. |
| `comment` | `true` | Write the PR comment. |
| `sarif` | `true` | Upload to code scanning (needs `security-events: write`; private repositories need GitHub code scanning turned on). |
| `github-token` | the workflow token | Used for the PR comment only. |

Outputs: `findings`, `failing`.

Skip paths with a `.scriptsoldignore` file (one pattern per line, like `.gitignore`).

## On your own machine

The CLI is the npm package [scriptsold](https://www.npmjs.com/package/scriptsold) (Node 20 or later, no install needed):

```sh
npx scriptsold scan .
npx scriptsold scan . --json
npx scriptsold scan . --sarif scriptsold.sarif --fail-on ended
npx scriptsold scan https://gitlab.com/group/project
npx scriptsold scan https://bitbucket.org/workspace/repository
npx scriptsold scan https://dev.azure.com/org/project/_git/repository
npx scriptsold scan sbom.json      # a CycloneDX or SPDX JSON SBOM, a lockfile or any one dependency file
npx scriptsold scan https://github.com/owner/repository
npx scriptsold scan . --fix
```

`--fix` previews, without writing anything, the rewrite for each dead API call that can be replaced in full, and the upgrade edits for each runtime past its end of life (version pins moved to the lowest release line still supported for 6+ months, known removals rewritten, a TODO where only a person can change the line) and for each retired GitHub runner image, each with its upgrade estimate.

A public GitHub, GitLab (groups and subgroups too), Bitbucket or Azure DevOps repository can be scanned by its address, without a clone: its archive is downloaded to your machine and read in memory, and each finding links to its line at the scanned commit (Bitbucket and Azure DevOps from 0.1.7). Exit code 1 when a finding fails the build, 0 when none does, 2 when the scan could not run. `--offline` skips the end-of-life check, so nothing is sent anywhere.

### What dies first (from 0.1.8)

```sh
npx scriptsold forecast                # this folder
npx scriptsold forecast https://github.com/owner/repository
npx scriptsold forecast package.json --json
```

`forecast` reads the same files the same way and gives every API, runtime and package the chance it stops working or stops being supported within 6, 12 and 24 months, in three lanes: dies for sure (a published end date inside 24 months, or already ended), likely, and safe for now, sorted by what breaks first, each with its dated reasons, source links and fix. It never fails the build (exit 0). How it works and how it did on things that really died: [scriptsold.com/prescience](https://scriptsold.com/prescience#method).

## Other CI and before every commit

The same check runs in pre-commit, husky, lint-staged, GitLab CI/CD, Bitbucket Pipelines, Azure Pipelines and Jenkins. Set-up for each: [docs/ci.md](docs/ci.md), or copy-paste from [scriptsold.com/ci](https://scriptsold.com/ci/).

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/OsakaSaul/scriptsold-action
    rev: v0.1.5
    hooks:
      - id: scriptsold
```

## What it finds

- Calls to APIs that shut down, are scheduled to end, or moved (the list behind [Sunset Watch](https://watch.scriptsold.com/)), in JavaScript, TypeScript, Python, Ruby, PHP, Go, Java, shell, curl and more.
- Runtimes and frameworks past or near their end of life, from `.nvmrc`, `.python-version`, `package.json` engines, Dockerfiles and more.
- Deprecated packages in `package.json`, `requirements.txt`, `pyproject.toml`, `Gemfile.lock`, `composer.json`, `go.mod`, `Cargo.toml`, `pom.xml` and lock files.

MIT licence.
