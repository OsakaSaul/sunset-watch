# Scriptsold in every CI and on every commit

The same check everywhere: `npx scriptsold scan .` exits 1 when code calls an API that has shut down, or one ending within 90 days (`--days`), and when a runtime is past its end of life. Your code is read where it runs and never sent anywhere. For the end-of-life and deprecation check only package names, versions and runtime versions go to scriptsold.com; `--offline` skips that.

Copy-paste versions of everything below: https://scriptsold.com/ci/

## Before the commit

### pre-commit

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/OsakaSaul/scriptsold-action
    rev: v0.1.5
    hooks:
      - id: scriptsold
        # args: [--offline]          # nothing leaves the machine
        # args: [--fail-on, ended]   # only APIs that already shut down
```

Only the staged files are read. A commit that adds a call to a dead API stops with the file, line and the vendor's notice.

### husky

```sh
# .husky/pre-commit
npx --yes scriptsold scan --staged
```

`--staged` reads the staged copy of each staged file through git, so edits you have not added cannot hide a finding.

### lint-staged

```json
{
  "lint-staged": {
    "*": "scriptsold scan --files"
  }
}
```

Every staged file can go to it: it reads only code files and package manifests and skips the rest.

## In the pipeline

### GitHub Actions

See the [README](../README.md): `uses: OsakaSaul/scriptsold-action@v0.1.5` adds a pull request comment, a job summary and code scanning alerts.

### GitLab CI/CD

```yaml
# .gitlab-ci.yml
include:
  - remote: 'https://raw.githubusercontent.com/OsakaSaul/scriptsold-action/v0.1.5/templates/scriptsold.yml'
    inputs:
      fail-on: scheduled   # kev | ended | scheduled | deprecated
      days: '90'
```

Inputs: `stage` (test), `path` (.), `fail-on`, `days`, `version` (latest), `image` (node:22-alpine). The job runs on merge requests and on the default branch, and keeps `scriptsold-report.md` as an artifact. On GitLab CI the report links each finding to its line in your project (from 0.1.5).

### Bitbucket Pipelines

```yaml
# bitbucket-pipelines.yml
image: node:22
pipelines:
  pull-requests:
    '**':
      - step:
          name: Dead API check
          script:
            - npx --yes scriptsold scan . --markdown scriptsold-report.md
          artifacts:
            - scriptsold-report.md
  branches:
    main:
      - step:
          name: Dead API check
          script:
            - npx --yes scriptsold scan .
```

From 0.1.7 the report links each finding to its line in your repository at the built commit (`BITBUCKET_REPO_FULL_NAME`, `BITBUCKET_COMMIT`).

### Azure Pipelines

```yaml
# azure-pipelines.yml
trigger: [main]
pr: [main]
pool:
  vmImage: ubuntu-latest
steps:
  - task: NodeTool@0
    inputs:
      versionSpec: '22.x'
  - script: npx --yes scriptsold scan . --markdown $(Build.ArtifactStagingDirectory)/scriptsold-report.md
    displayName: Dead API check
  - publish: $(Build.ArtifactStagingDirectory)/scriptsold-report.md
    artifact: scriptsold-report
    condition: always()
```

From 0.1.7, with an Azure Repos repository, the report links each finding to its line at the built commit (`BUILD_REPOSITORY_URI`, `BUILD_SOURCEVERSION`).

### Jenkins

```groovy
// Jenkinsfile
pipeline {
  agent { docker { image 'node:22' } }
  stages {
    stage('Dead API check') {
      steps {
        sh 'npx --yes scriptsold scan . --markdown scriptsold-report.md'
      }
      post {
        always { archiveArtifacts artifacts: 'scriptsold-report.md', allowEmptyArchive: true }
      }
    }
  }
}
```

### Any other CI

Node 20 or later, then `npx --yes scriptsold scan .`. Exit code 0: nothing fails. 1: a finding fails the build. 2: the command could not run.

## Options

| Flag | What it does |
|---|---|
| `--fail-on kev\|ended\|scheduled\|deprecated` | What fails the build (default `scheduled`). A vulnerability on CISA's Known Exploited Vulnerabilities list fails at every level; other known vulnerabilities at `deprecated`. |
| `--days N` | A scheduled end fails only within N days (default 90). |
| `--files a.js b.py` | Scan only these files. |
| `--staged` | Scan the staged copy of staged files. |
| `--json`, `--sarif FILE`, `--markdown FILE` | Machine-readable output. |
| `--offline` | Skip the end-of-life check; nothing is sent anywhere. |

Ignore paths in `.scriptsoldignore` (same pattern style as `.gitignore`).
