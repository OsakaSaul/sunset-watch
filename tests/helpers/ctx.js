// A complete test context: a D1 stand-in with the real schema, a clock, a fake SES, the 22 services seeded, and
// a waitUntil whose work the test can wait for with flush(). The settings are the real ones except the secrets.
import { createD1 } from './d1.js';
import { createClock } from './clock.js';
import { createFakeSes } from './fake-ses.js';
import { createLimiter } from '../../src/lib/limits.js';
import { REGISTRY } from '../../src/generated/registry.js';
import { toServiceRow } from '../../src/lib/registry.js';
import { upsertServiceStatement } from '../../src/lib/services-db.js';

export const ORIGIN = 'https://watch.scriptsold.com';
export const TEST_ENV = {
  PUBLIC_ORIGIN: ORIGIN,
  SES_REGION: 'us-east-2',
  MAIL_FROM: 'Sunset Watch <hello@scriptsold.com>',
  MAINTAINER_EMAIL: 'hello@scriptsold.com',
  DAILY_SEND_CAP: '150',
  DRAIN_BATCH: '4',
  SES_CONFIG_SET: '',
  SNS_TOPIC_ARN: '',
  APP_SECRET: 'test-app-secret-not-real-0123456789',
  SES_ACCESS_KEY_ID: 'TESTKEYID0000000000',
  SES_SECRET_ACCESS_KEY: 'test-secret-key-not-real-0000000000',
};

export async function seedServices(ctx, registry = ctx.registry) {
  const iso = new Date(ctx.now()).toISOString();
  const baseline = registry.copied ? registry.copied.baseline_ids : [];
  await ctx.db.batch(registry.apis.map((a) => upsertServiceStatement(ctx, toServiceRow(a, 'test-rev', iso, baseline))));
}

export async function makeTestCtx({ env = {}, sesScript, start, registry = REGISTRY, seed = true, limiter } = {}) {
  const db = createD1();
  const clock = createClock(start);
  const ses = createFakeSes(sesScript);
  const pending = [];
  const ctx = {
    db,
    env: { ...TEST_ENV, ...env },
    fetch: ses.fetch,
    now: clock.now,
    waitUntil: (p) => pending.push(p),
    registry,
    limiter: limiter || createLimiter({ max: 1000, windowMs: 3600 * 1000 }),
  };
  if (seed) await seedServices(ctx);
  return { ctx, db, clock, ses, flush: async () => { while (pending.length) await Promise.all(pending.splice(0)); } };
}

// A request as a browser page on the site would send it.
export function req(path, { method = 'POST', body, origin = ORIGIN, cookie, headers = {}, ip = '203.0.113.7', raw } = {}) {
  const h = { 'cf-connecting-ip': ip, ...headers };
  if (origin !== null) h.origin = origin;
  if (cookie) h.cookie = cookie;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  return new Request(`${ORIGIN}${path}`, { method, headers: h, body: method === 'GET' || method === 'HEAD' ? undefined : payload });
}

// The value of the session cookie in a response, as the browser would send it back.
export function cookieFrom(res) {
  const c = res.headers.get('set-cookie') || '';
  const m = /^(__Host-sw=[^;]*)/.exec(c);
  return m ? m[1] : null;
}

// The token in the fragment of the first link of the given kind in a text email.
export function tokenFromText(text, path) {
  const m = new RegExp(`${path.replace('/', '\\/')}#(\\d+\\.[A-Za-z0-9_-]{43})`).exec(text);
  return m ? m[1] : null;
}
