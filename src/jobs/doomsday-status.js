// Row 6135: the daily status-page read behind the Doomsday Check. The seed list (well-known vendors people ask about) and
// every company already looked up are read once a day, a few per run, the never-read first, then the oldest. Free: the
// standard public incidents feed, no key. src/lib/doomsday-findings.js says what a status page counts for.
import { readStatus, storeStatus, statusReadsOn, STATUS_HOURS } from '../lib/doomsday-findings.js';
import { minusHours, nowIso, plusMinutes } from '../lib/time.js';

export const EVERY_MINUTES = 10;
export const PER_RUN = 8;
// The companies shown first in "Recently checked": well-known vendors that publish a status feed.
export const SEED = `stripe.com twilio.com sendgrid.com mailgun.com supabase.com vercel.com netlify.com render.com fly.io cloudinary.com
mapbox.com plaid.com launchdarkly.com segment.com mixpanel.com sentry.io zoom.us dropbox.com box.com asana.com github.com circleci.com
docker.com digitalocean.com cloudflare.com hubspot.com canva.com typeform.com zapier.com retool.com mongodb.com
snowflake.com klaviyo.com brevo.com imgix.com newrelic.com atlassian.com airtable.com shopify.com figma.com miro.com loom.com calendly.com
clearbit.com braze.com`.split(/\s+/).filter(Boolean);

// The next domains to read: never read first (seed order), then the stalest older than a day.
export async function nextStatusDomains(ctx, n = PER_RUN) {
  const read = new Map((await ctx.db.prepare('SELECT domain, checked_at FROM doomsday_status').all()).results.map((r) => [r.domain, r.checked_at]));
  const asked = (await ctx.db.prepare('SELECT domain FROM vendor_risk ORDER BY checked_at DESC LIMIT 300').all()).results.map((r) => r.domain);
  const all = [...new Set([...SEED, ...asked])];
  const stale = minusHours(ctx, STATUS_HOURS);
  const never = all.filter((d) => !read.has(d));
  const old = all.filter((d) => read.has(d) && read.get(d) < stale).sort((a, b) => String(read.get(a)).localeCompare(String(read.get(b))));
  return [...never, ...old].slice(0, n);
}

export const doomsdayStatusJob = {
  name: 'doomsday-status',
  schedule(ctx) { return plusMinutes(ctx, EVERY_MINUTES); },
  async due(ctx, row) { return statusReadsOn(ctx.env) && Boolean(row.next_due_at) && row.next_due_at <= nowIso(ctx); },
  async run(ctx, row) {
    const state = row ? JSON.parse(row.state_json || '{}') : {};
    const list = await nextStatusDomains(ctx);
    const iso = nowIso(ctx);
    let found = 0;
    for (const d of list) {
      const s = await readStatus(ctx, d);
      if (s.host) found++;
      await storeStatus(ctx, s, iso);
    }
    return { state, read: list.length, found };
  },
};
