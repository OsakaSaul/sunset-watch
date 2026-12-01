// Measures what one cron tick costs, against the real code with a fake database, a fake SES and fake source pages.
// The free plan allows 50 database queries plus outgoing requests per invocation; this prints the worst tick of a
// busy 36 hours. It is a measurement of counts, not of time: CPU time per tick is a live check (docs/owner-steps.md).
//
//   node scripts/measure-ticks.mjs [subscribers]       (default 120)
import { makeTestCtx, addSubscriber, addEvent } from '../tests/helpers/ctx.js';
import { createFakePages } from '../tests/helpers/fake-pages.js';
import { runTick } from '../src/jobs/tick.js';
import { REGISTRY } from '../src/generated/registry.js';
const subscribers = Number(process.argv[2] || 120);
// the real registry (28 entries), not the 22 starting entries the tests use
const t = await makeTestCtx({ start: '2026-12-01T00:00:00.000Z', registry: REGISTRY });
const pages = createFakePages({});
let requests = 0;
const sesFetch = t.ctx.fetch;
t.ctx.fetch = (url, init) => {
  requests += 1;
  return String(url).includes('amazonaws.com') ? sesFetch(url, init) : pages.fetch(url, init);
};
for (let i = 0; i < subscribers; i += 1) await addSubscriber(t, `person${i}@example.com`, { services: ['proxycurl', 'clearbit-enrichment', 'bing-search'] });
await addEvent(t, 'proxycurl', 'update');
await addEvent(t, 'bing-search', 'update');
const rows = [];
const ticks = 36 * 12;
for (let i = 0; i < ticks; i += 1) {
  t.db.resetStats();
  requests = 0;
  const r = await runTick(t.ctx);
  const ran = Object.keys(r).filter((k) => k !== 'outbox');
  rows.push({ at: t.clock.iso(), queries: t.db.stats.queries, requests, total: t.db.stats.queries + requests, job: ran[0] || '-' });
  t.clock.minutes(5);
}
const worst = rows.reduce((a, b) => (b.total > a.total ? b : a));
const byJob = {};
for (const r of rows) {
  const j = (byJob[r.job] ||= { ticks: 0, maxQ: 0, maxR: 0, maxTotal: 0 });
  j.ticks += 1; j.maxQ = Math.max(j.maxQ, r.queries); j.maxR = Math.max(j.maxR, r.requests); j.maxTotal = Math.max(j.maxTotal, r.total);
}
const sent = t.db.count('outbox', "status = 'accepted'");
console.log(`subscribers: ${subscribers}, ticks: ${ticks} (36 hours), emails accepted: ${sent}, queued: ${t.db.count('outbox', "status = 'queued'")}`);
console.log(`worst tick: ${worst.total} (queries ${worst.queries} + outgoing requests ${worst.requests}) at ${worst.at}, job ${worst.job}`);
console.table(byJob);
process.exitCode = worst.total <= 50 ? 0 : 1;
