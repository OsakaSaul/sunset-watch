# Aftergame data (row 6095)

How data/aftergame.json was built. Run from a scratch folder, in order; each step reads the last one's file.

1. fetch.mjs     the encyclopedia's "online games by year of shutdown" categories (and the inactive online games ones),
                 with each article's text (pages.json).
2. parse.mjs     one record per game: name, publisher, developer, official site, the shutdown date from a sentence that
                 says so with the citation in that sentence, fan-run or preserved servers only where a cited sentence says
                 so (games.json). The year must match the year category.
3. verify.mjs    an exact date stays only if the cited page shows that date near shutdown words, or the open knowledge
                 base has the same date; otherwise it falls back to the year of the category (games-verified.json).
4. wayback.mjs   the last archived copy of the official site before the shutdown, and a second try for dead cited pages
                 through their archived copy (games-final.json).
5. build-data.mjs  games-final.json -> data/aftergame.json (the committed source of truth for the pages and the seed).

Nothing is guessed: a fact without a source is left out and shown as "Not known".
