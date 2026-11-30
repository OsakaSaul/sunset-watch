# Structure

```
.kiro/specs/sunset-watch/   requirements.md, design.md, tasks.md
.kiro/steering/             product.md, tech.md, structure.md
data/registry.json          the registry (a copy of scriptsold's at 744da3d, edited only here)
migrations/                 numbered SQL files, applied to D1 and to the test database
src/worker.js               fetch() and scheduled()
src/api/                    request handlers
src/jobs/                   cron jobs and the tick
src/lib/                    db helpers, crypto, tokens, sigv4, ses, sns, registry, classify, text, limits
src/emails/                 confirm, signin, alert, maintainer
src/generated/              written by scripts/build-site.mjs; committed; a test checks it is current
public/                     the static site; public/engine/detect.js is an unchanged copy from scriptsold
scripts/                    build-site, run-tests, entry, deploy, layout-harness
tests/                      node --test; tests/helpers/ holds the fakes
docs/                       owner-steps, accessibility, run-log
```

## Conventions
- File names kebab-case. Functions that touch the world take a `ctx` (db, env, now, fetch) so tests can fake each part.
- Times are UTC ISO 8601 text written by the code from ctx.now(), never by SQL defaults.
- public/engine/detect.js is never edited; a test checks its hash against data/registry.json's `copied` record.
- Never add .kiro or any sub-folder to .gitignore.
