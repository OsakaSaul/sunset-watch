# Tech

## Stack (as designed in .kiro/specs/sunset-watch/design.md; do not replace it)
- Plain JavaScript, ES modules, Node 22.5 or later (tests use node:sqlite). No TypeScript. No runtime dependencies and no dev dependencies; Wrangler is run with npx.
- Tests: node --test, offline, no real email, no real network. SES, source pages and SNS certificates are fakes. D1 is replaced by an adapter over node:sqlite built from the real migration files.
- Hosting: one Cloudflare Worker with static assets (public/), one D1 database, one Cron Trigger, free tier, in the same Cloudflare account as scriptsold. Address https://watch.scriptsold.com. No KV, no R2, no Queues, no AI or model calls.
- Email: Amazon SES v2 over HTTPS (us-east-2), signed in the Worker with WebCrypto. Sender hello@scriptsold.com.

## Rules
- Free-tier limits shape the code: 10 ms CPU and 50 subrequests per invocation, 100,000 Worker requests a day, D1 5 million rows read and 100,000 rows written a day. Every job works in small steps and every D1 query uses an index.
- Secrets: SES_ACCESS_KEY_ID, SES_SECRET_ACCESS_KEY and APP_SECRET are Worker secrets set by the owner or by `wrangler secret put`. Never in a file, a log, an error text or a test fixture. The agent never opens C:\Users\ritekit\sonic-spotter-hq\.env.
- The agent never attaches the domain, touches DNS, logs in to Cloudflare, creates a token, or deploys unless the owner says go.
- Never log headers, bodies, addresses or tokens. Logs hold fixed event names and counts only.
- Every dynamic response sets Cache-Control: no-store. Every POST and DELETE under /api checks Origin.
- Accessibility: WCAG 2.1 AA, a tooltip (title) and an accessible name (aria-label) on every control and link, reduced motion respected, 390 px and 1200 px layouts without sideways scrolling.

## Commands
- npm test: builds the generated files, then runs all tests under Node 22.
- npm run build: writes src/generated/registry.js, public/registry.json and the service pages.
- npm run entry -- add | update | check: the only way to change data/registry.json.
- npm run deploy: tests, build, migrations, deploy. Needs a logged-in wrangler and the owner's go.
