// A complete test context: a D1 stand-in with the real schema, a clock, a fake SES, the 22 services seeded, and
// a waitUntil whose work the test can wait for with flush(). The settings are the real ones except the secrets.
import { createD1 } from './d1.js';
import { createClock } from './clock.js';
import { createFakeSes } from './fake-ses.js';
import { createLimiter } from '../../src/lib/limits.js';
import { REGISTRY, REGISTRY_REV } from '../../src/generated/registry.js';
import { baselineOf } from './baseline.js';
import { registryRev as computeRev, toServiceRow } from '../../src/lib/registry.js';
import { sha256Hex } from '../../src/lib/crypto.js';
import { upsertServiceStatement } from '../../src/lib/services-db.js';

export const ORIGIN = 'https://watch.scriptsold.com';
export const TEST_ENV = {
  PUBLIC_ORIGIN: ORIGIN,
  SES_REGION: 'us-east-2',
  MAIL_FROM: 'Scriptsold <hello@scriptsold.com>',
  MAINTAINER_EMAIL: 'hello@scriptsold.com',
  DAILY_SEND_CAP: '150',
  DRAIN_BATCH: '4',
  SES_CONFIG_SET: '',
  SNS_TOPIC_ARN: '',
  APP_SECRET: 'test-app-secret-not-real-0123456789',
  SES_ACCESS_KEY_ID: 'TESTKEYID0000000000',
  SES_SECRET_ACCESS_KEY: 'test-secret-key-not-real-0000000000',
  // Row 6055: the vendor page watch reads other sites; off in tests unless a test turns it on (tests/vendor-pages.test.js).
  VENDOR_PAGES: '0',
  DOOMSDAY_STATUS: '0',
  DOOMSDAY_PAGES: '0',   // row 6151: no page reads from the Doomsday Check in tests
  PRICE_HISTORY_KNOWN: '0',   // row 6569: no web archive reads unless a test turns them on
  STANDARDS: '0',        // row 6225: no header or OpenAPI reads unless a test turns them on
  SYNC_CHUNK: '10',      // row 6143: live it is 30; 10 lets the 22-entry fixture sync in parts   // row 6135: no status-page reads unless a test turns them on
};

export async function seedServices(ctx, registry = ctx.registry) {
  const iso = new Date(ctx.now()).toISOString();
  const baseline = registry.copied ? registry.copied.baseline_ids : [];
  await ctx.db.batch(registry.apis.map((a) => upsertServiceStatement(ctx, toServiceRow(a, 'test-rev', iso, baseline))));
}

export const BASELINE = baselineOf(REGISTRY);
export async function makeTestCtx({ env = {}, sesScript, start, registry = BASELINE, seed = true, limiter } = {}) {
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
    registryRev: registry === REGISTRY ? REGISTRY_REV : await computeRev(registry),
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
// path is '/confirm' (link '/confirm#<token>') or '/manage#signin=' (link '/manage#signin=<token>').
export function tokenFromText(text, path) {
  const prefix = path.includes('#') ? path : `${path}#`;
  const m = new RegExp(`${prefix.replace(/[/#=]/g, (c) => `\\${c}`)}(\\d+\\.[A-Za-z0-9_-]{43})`).exec(text);
  return m ? m[1] : null;
}

// ---- direct database helpers for the job tests ----
let counter = 0;

export async function addSubscriber(t, email, { status = 'confirmed', services = [], watchedAt } = {}) {
  const iso = t.clock.iso();
  const r = await t.db.prepare('INSERT INTO subscribers (email, status, created_at, confirmed_at) VALUES (?, ?, ?, ?) RETURNING id').bind(email, status, iso, status === 'confirmed' ? iso : null).all();
  const id = r.results[0].id;
  for (const s of services) await t.db.prepare('INSERT INTO watches (subscriber_id, service_id, created_at) VALUES (?, ?, ?)').bind(id, s, watchedAt || iso).run();
  return id;
}

export const stateOfService = (t, id, over = {}) => {
  const s = t.db.row('SELECT * FROM services WHERE id = ?', id);
  return { name: s.name, status: s.status, date: s.date, summary: s.summary, source_url: s.source_url, source_read_on: s.source_read_on, quote: s.quote, ...over };
};

export async function addEvent(t, serviceId, kind = 'update', { old, nw, at } = {}) {
  counter += 1;
  const newState = nw || stateOfService(t, serviceId, { date: '2027-03-01', status: 'scheduled' });
  const oldState = kind === 'new' ? null : old || stateOfService(t, serviceId);
  const r = await t.db.prepare('INSERT INTO service_events (service_id, kind, old_json, new_json, new_hash, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id').bind(serviceId, kind, oldState ? JSON.stringify(oldState) : null, JSON.stringify(newState), await sha256Hex(`${serviceId}:${counter}`), at || t.clock.iso()).all();
  return r.results[0].id;
}

// Moves the clock to just after the given UTC time of day on the next day.
export function toNextUtc(t, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(t.clock.now());
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 30);
  if (at <= t.clock.now()) at += 86400000;
  t.clock.set(at);
}
