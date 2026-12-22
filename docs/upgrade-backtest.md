# Upgrade check: backtest on real public upgrades (row 6257, 2026-12-22)

`node scripts/upgrade-backtest.mjs` (12 cases) and `--holdout` (4 more). For each commit that upgraded a package, the check
reads the repository at the commit before it (its parent) and its answer is compared with what the commit changed.
A hit is a place we named on a line the commit changed (within 1 line); a false alarm is a place on a line it left alone.
Reads public GitHub only; no Worker request, no AI spend.

## The 12 cases, final records

| Repository (commit) | Upgrade | Answer | Places | Hits | False alarms | Notes |
|---|---|---|---|---|---|---|
| AngellusMortis/sxm-player (519d5a71d197) | pydantic 1 to 2 | places | 10 | 10 | 0 | 17 changed lines unnamed: comments, `Optional[str]` defaults (listed as check by hand), a multi-line `.copy(` |
| tmlnaliaka/MyDawaPharmacy (3c1d7d1639c1) | pydantic 1 to 2 | places | 3 | 2 | 1 | the extra `.dict()` still runs on 2.x with a warning; the author left it |
| shruh19/studyhub (29e6301ee31c) | pydantic 1 to 2 | places | 6 | 4 | 2 | the same: `.dict()` left by the author, warns on 2.x |
| mitwelten/mitwelten-db-backend (a5bb8e70b83a) | pydantic 1 to 2 | cannot tell | 0 | 0 | 0 | the archive is over the 20 MB read limit, so the check says it read only part. Correct: no false "nothing breaks" |
| biolab/orange3 (3517623b2632) | numpy 1 to 2 | places | 15 | 15 | 0 | 13 unnamed: tests and lines changed for other reasons |
| VirtualFlyBrain/VFB_neo4j (203618e67b06) | numpy 1 to 2 | places | 3 | 3 | 0 | |
| OpenEIT/OpenEIT (34d34439e566) | numpy 1 to 2 | places | 1 | 1 | 0 | |
| hectorga8/aero-tacs (d322f26dd29e) | express 4 to 5 | nothing breaks | 0 | 0 | 0 | the commit changed no code, only package.json. Correct |
| Aterfax/Vibe-sneaker (1a6e314db834) | express 4 to 5 | places | 1 | 1 | 0 | `app.get('*')` |
| vagnernogueira/dontpad (f4411033c819) | express 4 to 5 | places | 1 | 1 | 0 | `'/:documentId(*)'`; 9 unnamed lines are a typing refactor of req.query |
| 0xRishav/Rstore-pr (2ff42a1ef6f1) | react-router-dom 5 to 6 | places | 13 | 11 | 2 | the 2 "false alarms" are real: `useHistory` left in productsContext.jsx while the repo is on 6.30 |
| ejerenwaavis/SmartStop (dc898ee6fe8b) | mongoose 5 to 8 | places | 3 | 3 | 0 | connect options removed in 6 |

Totals: 56 places, 51 hits; of the other 5, 2 are real leftovers the authors missed and 3 are calls that still run with a
deprecation warning (now worded so). bhattaraiharsha/nvidia-storefront (97b419b97cf5) was dropped: its parent did not use
react-router at all.

Honest note: these 12 were also used to fix the records. The first run after the scanner fix (before any record change)
gave two wrong "Nothing we know of breaks here" (Vibe-sneaker and dontpad: Express route syntax `'*'` and `(*)`), one
false alarm from the type-definition comparison (mongoose `connection`, declared inside `declare module`), and missed
`from_orm`, bare `.dict()` in files without the import, `ndarray.ptp()`, `history.push` and the mongoose 6 options.

## Holdout (never used to tune, first run)

| Repository (commit) | Upgrade | Answer | Places | Hits | False alarms | Notes |
|---|---|---|---|---|---|---|
| shany10/socket (89c616419f23) | express 4 to 5 | nothing breaks | 0 | 0 | 0 | correct: the old server only used express.static; the commit moved files |
| emerald-geomodelling/libaarhusxyz (dba5639abc6c) | numpy 1 to 2 | places | 2 | 2 | 0 | |
| andersonkaiti/my-contacts (945a8cb4526f) | react-router-dom 5 to 6 | places | 2 | 2 | 0 | unnamed lines are comments |
| mintme-com/explorer (ebe0b50bb491) | mongoose 4 to 8 | places | 22 | 22 | 0 | misses: `useMongoClient` (5), `Model.update(` and `.exec((err) =>` callbacks (7); added afterwards, now 49 of 49 |

Holdout first run: 26 places, 26 hits, 0 false alarms, one correct "nothing breaks", 3 kinds of real miss in one large
mongoose jump (fixed after, so no longer a holdout).

## Limits found

- A repository archive over 20 MB, or over 6,000 entries, is read in part: the answer is then never "nothing breaks".
- Records cover the listed packages only; any other package answers "We cannot tell" with the makers' notes.
- A change that spans lines (a call whose arguments sit on the next lines) is matched on its first line only.
- Pydantic 2 still runs most v1 calls with a warning; those places are named, and say so.
