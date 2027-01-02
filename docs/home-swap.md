# Swapping the Scriptsold home (row 5920)

scriptsold.com/ is the frozen Kiroween build (the scriptsold Cloudflare Pages project) until judging ends on 2027-01-29.
The new suite home is built here (`scripts/home-page.mjs`, run by `npm run build`) and served by this Worker at
https://scriptsold.com/home/ with `noindex`. A dated cc_tasks row (2027-01-30 10:00 JST) does the swap.

## Before the swap

1. Check the Devpost results page for Kiroween. If judging is not over, re-date the row; do not swap.
2. Nothing in the scriptsold repo is deleted or changed; the Kiroween build stays reachable on its pages.dev address.

## The swap (this repo only)

1. `wrangler.toml`: add `{ pattern = "scriptsold.com/", zone_name = "scriptsold.com" }` to `routes` (exact match: the Worker
   then answers only the bare home; every other path still goes to the Pages project).
2. `src/worker.js`, in `handle()` before the static assets: when the host is `scriptsold.com` and the path is `/`, serve the
   asset `/home/index.html` (same headers as `/home/*` in `public/_headers`, without `X-Robots-Tag`).
3. `scripts/home-page.mjs`: drop `<meta name="robots" content="noindex">` (canonical is already https://scriptsold.com/), and
   point the brand link at `/`. `public/_headers`: remove `X-Robots-Tag: noindex` from `/home/*`, and make `/home/` answer a
   301 to `/` (or keep it noindex) so there is one address.
4. `npm run build`, `npm test`, `npm run deploy`, then IndexNow for https://scriptsold.com/ (the Worker's indexnow script).
   Row 7880 (2027-01-02): the new home already has the share image (/home/og.png), the icons, the changelog link (/changelog), the
   demo link (/scan/?example=1) and the account link. The launch check of FoxPlug gave /home/ 11 of 11; the frozen front page has 5
   of 11 until this swap. Also add the route `scriptsold.com/favicon.ico` (public/favicon.ico is there), so that every page has the icon.
5. Check: https://scriptsold.com/ answers 200 with the new page, its scan works (See the whole example result, Scan), /scan/, /repo/..., /site/...
   and /mcp still answer; Lighthouse mobile 90+ for performance and SEO.

## Back out

Remove the `scriptsold.com/` route and deploy: the Pages project answers the home again.
