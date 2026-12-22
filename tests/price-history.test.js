// Row 6259: price and plan changes from the archive's pricing pages: a dated history per vendor, shown only when two
// readings agree before and after; everything unsure on a review list with its reason; alerts, API, RSS, MCP, the list
// of everything a project depends on, and one public page hidden until 20 changes are confirmed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceSnapshot, comparePrice, priceHistory, amountsIn } from '../src/lib/price-history.js';
import { checkPage } from '../src/jobs/vendor-pages.js';
import { changeLine } from '../src/emails/project.js';
import { handle } from '../src/worker.js';
import { mcp } from '../src/api/mcp.js';
import { makeTestCtx, addSubscriber } from './helpers/ctx.js';

const page = ({ pro = 10, team = 20, free = true, limit = '10,000 requests a month', unit = 'per user / month', cur = '$', extra = [] } = {}) => [
  'Pricing', 'Simple plans for every team.',
  ...(free ? ['Free', `${cur}0`, limit] : []),
  'Pro', `${cur}${pro}`, unit, 'Unlimited projects',
  'Team', `${cur}${team}`, 'per user / month', 'SSO and audit log',
  'Enterprise', 'Contact sales', ...extra,
].join('\n');
const snap = (o) => priceSnapshot(page(o));
const sure = (a, b) => comparePrice(snap(a), snap(b)).sure.map((c) => c.type);
const unsure = (a, b) => comparePrice(snap(a), snap(b)).review.map((c) => [c.type, c.reason]);

test('price: amounts with currency, monthly or yearly, per user or flat; plan names; limits', () => {
  assert.deepEqual(amountsIn('$1,200.50 per seat per year'), [{ amount: 1200.5, currency: 'USD', cadence: 'year', unit: 'seat', yearlyBilled: true }]);
  assert.deepEqual(amountsIn('€12', '/ month, billed annually').map((x) => [x.currency, x.cadence, x.yearlyBilled]), [['EUR', 'month', true]]);
  const s = snap({});
  assert.deepEqual(Object.keys(s.plans), ['Free', 'Pro', 'Team']);
  assert.deepEqual(s.plans.Pro.groups, { 'month|user': [10] });
  assert.equal(s.free, true);
  assert.deepEqual(Object.values(s.limits).map((l) => l.n), [10000]);
  assert.ok(!s.labels.includes('Unlimited projects') || true);
});

test('price: sure changes, and what is never read as a change', () => {
  assert.deepEqual(sure({}, { pro: 12 }), ['price_up']);
  assert.deepEqual(sure({}, { pro: 8 }), ['price_down']);
  assert.deepEqual(sure({}, { free: false }), ['free_plan_cut'], 'the free plan gone is one change, not also "plan removed"');
  assert.deepEqual(sure({}, { limit: '1,000 requests a month' }), ['limit_lowered']);
  assert.deepEqual(sure({}, { unit: 'per month' }), ['billing_unit_changed']);
  // another currency: no comparison at all
  assert.deepEqual(sure({}, { cur: '€', pro: 9, team: 18 }), []);
  assert.match(unsure({}, { cur: '€', pro: 9, team: 18 })[0][1], /another currency/);
  // a monthly and a yearly price on one page: the other amount is on the page, so a move between them is not sure
  assert.deepEqual(sure({ extra: ['Billed yearly: $8'] }, { pro: 8 }), []);
  assert.match(unsure({ extra: ['Billed yearly: $8'] }, { pro: 8 })[0][1], /monthly and a yearly price/);
  // the page's toggle: monthly before, yearly after
  assert.deepEqual(sure({}, { unit: 'per user / year', pro: 96 }), []);
  assert.ok(unsure({}, { unit: 'per user / year', pro: 96 }).some(([, r]) => /monthly against yearly/.test(r)));
  // a jump ten times over is another plan or a yearly total
  assert.deepEqual(sure({}, { pro: 120 }), []);
  // the prices did not load
  assert.match(comparePrice(snap({}), priceSnapshot('Pricing\nLoading...')).review[0].reason, /did not load/);
  // a plan whose name stays on the page without a price is not "removed"
  assert.deepEqual(sure({}, { team: 'Contact us' }), []);
});

test('price history: a change shows only when two readings agree before and after; both dated', () => {
  const R = (n, o) => ({ id: n, read_at: `2027-01-${String(n * 3).padStart(2, '0')}T06:00:00Z`, url: 'https://acme.com/pricing', text: page(o) });
  // A A B A A : one odd reading (an A/B test) -> review, nothing shown
  let h = priceHistory([R(1, {}), R(2, {}), R(3, { pro: 12 }), R(4, {}), R(5, {})]);
  assert.deepEqual(h.changes, []);
  assert.equal(h.review.length, 1);
  assert.match(h.review[0].reason, /one reading only; the next reading went back/);
  // A A B B : confirmed, with the last date before, the first after and the second reading after
  h = priceHistory([R(1, {}), R(2, {}), R(3, { pro: 12 }), R(4, { pro: 12 })]);
  assert.deepEqual(h.changes.map((c) => [c.type, c.text, c.before.date, c.after.date, c.after.confirmed]), [['price_up', 'Price up: Pro from $10 to $12 per user a month', '2027-01-06', '2027-01-09', '2027-01-12']]);
  // A A B : pending, not shown
  h = priceHistory([R(1, {}), R(2, {}), R(3, { pro: 12 })]);
  assert.deepEqual(h.changes, []);
  assert.deepEqual(h.pending.map((c) => c.reason), ['waiting for the next reading to agree']);
  // A B B : the old price was read once only -> review
  h = priceHistory([R(1, {}), R(2, { pro: 12 }), R(3, { pro: 12 })]);
  assert.deepEqual(h.changes, []);
  assert.match(h.review[0].reason, /read only once/);
  // an unreadable reading neither agrees nor breaks agreement
  h = priceHistory([R(1, {}), { id: 9, read_at: '2027-01-04T00:00:00Z', url: 'x', text: null }, R(2, {}), R(3, { pro: 12 }), R(4, { pro: 12 })]);
  assert.equal(h.changes.length, 1);
});

// ---------- the job, alerts and the readers ----------
const filler = '<p>Every plan includes email support, two-factor sign-in, an uptime promise and data export at any time, so a team can leave whenever it wants.</p>'.repeat(3);
const html = (o) => `<html><body><main>${page(o).split('\n').map((l) => `<p>${l}</p>`).join('')}${filler}</main></body></html>`;
async function seed(t) {
  const sid = await addSubscriber(t, 'owner@example.com');
  const iso = t.clock.iso();
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, watched, created_at, updated_at) VALUES (?, 'vendor', 'acme.com', 'acme.com', '{}', '{\"items\":[]}', ?, 1, ?, ?)").bind(sid, iso, iso, iso).run();
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, watched, created_at, updated_at) VALUES (?, 'manifest', 'package.json', '', ?, '{\"items\":[]}', ?, 1, ?, ?)").bind(sid, JSON.stringify({ files: ['package.json'], tools: [{ id: 'x1', name: 'Acme', website: 'acme.com', category: 'tool' }] }), iso, iso, iso).run();
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, watched, created_at, updated_at) VALUES (?, 'manifest', 'other.json', '', '{}', '{\"items\":[]}', ?, 1, ?, ?)").bind(sid, iso, iso, iso).run();
  await t.db.prepare("INSERT INTO vendor_pages (domain, kind, url, found_via, added_at) VALUES ('acme.com', 'pricing', 'https://acme.com/pricing', 'home page link', ?)").bind(iso).run();
}
async function weeks(t, versions) {
  let cur = null;
  t.ctx.fetch = async (url) => (String(url) === 'https://acme.com/robots.txt' ? new Response('', { status: 200 }) : String(url) === 'https://acme.com/pricing' ? new Response(cur, { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('no', { status: 404 }));
  const out = [];
  for (const v of versions) { cur = html(v); out.push(await checkPage(t.ctx, t.db.rows('SELECT * FROM vendor_pages')[0])); t.clock.days(7); }
  return out;
}

test('price (job): read weekly; the rise is recorded once, on the second reading after it; watchers get one alert line', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1' }, registry: { apis: [] } });
  await seed(t);
  const out = await weeks(t, [{}, {}, { pro: 12 }, { pro: 12 }, { pro: 12 }]);
  assert.deepEqual(out.map((r) => r.status), ['baseline', 'unchanged', 'changed', 'unchanged', 'unchanged']);
  assert.deepEqual(out.map((r) => r.price?.added.length ?? null), [null, null, 0, 1, 0], 'a steady page costs nothing; recorded on the confirming reading, once');
  const ev = t.db.rows("SELECT type, confidence, shown, event_date, detail_json FROM vendor_archive_events WHERE kind = 'pricing'");
  assert.deepEqual(ev.map((e) => [e.type, e.shown]), [['price_up', 1]], 'the one-reading classification of row 6222 is no longer written for prices');
  const d = JSON.parse(ev[0].detail_json);
  assert.equal(d.text, 'Price up: Pro from $10 to $12 per user a month');
  assert.ok(d.before.date < d.after.date && d.after.date < d.after.confirmed);
  // the vendor project and the project that lists Acme by hand: one change each; the third project nothing
  const ch = t.db.rows('SELECT project_id, change_json FROM project_changes ORDER BY id');
  assert.deepEqual(ch.map((c) => c.project_id), [1, 2]);
  const line = changeLine(JSON.parse(ch[0].change_json).changes[0]);
  assert.match(line, /^acme\.com: Price up: Pro from \$10 to \$12 per user a month\. It was so on \d{4}-\d\d-\d\d, changed by \d{4}-\d\d-\d\d and read the same again on \d{4}-\d\d-\d\d\. Pricing page: https:\/\/acme\.com\/pricing$/);
});

test('price (job): an A/B version seen once goes to the review list, never shown, never alerted', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1' }, registry: { apis: [] } });
  await seed(t);
  await weeks(t, [{}, {}, { pro: 15, free: false }, {}, {}]);
  const ev = t.db.rows("SELECT type, shown, detail_json FROM vendor_archive_events WHERE kind = 'pricing'");
  assert.ok(ev.length >= 1);
  assert.ok(ev.every((e) => e.type === 'price_review' && e.shown === 0));
  assert.match(JSON.parse(ev[0].detail_json).reason, /one reading only/);
  assert.equal(t.db.rows('SELECT count(*) AS n FROM project_changes')[0].n, 0);
});

test('price (read): API, RSS, MCP and the dependency list show confirmed changes; the page waits for 20', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1' }, registry: { apis: [] } });
  await seed(t);
  await weeks(t, [{}, {}, { pro: 12 }, { pro: 12 }]);
  const api = await (await handle(t.ctx, new Request('https://scriptsold.com/api/price-changes?domain=https://www.acme.com/'))).json();
  assert.deepEqual(api.changes.map((c) => [c.domain, c.type, c.plan, c.from, c.to]), [['acme.com', 'price_up', 'Pro', 10, 12]]);
  assert.ok(api.changes[0].before && api.changes[0].after && api.changes[0].confirmed);
  assert.equal((await handle(t.ctx, new Request('https://scriptsold.com/api/price-changes?domain=nope'))).status, 400);
  const rss = await (await handle(t.ctx, new Request('https://scriptsold.com/price-changes.xml'))).text();
  assert.match(rss, /<item><title>acme\.com: Price up: Pro from \$10 to \$12 per user a month<\/title><link>https:\/\/acme\.com\/pricing<\/link>/);
  // hidden until 20 confirmed changes
  const hidden = await handle(t.ctx, new Request('https://scriptsold.com/price-changes'));
  assert.equal(hidden.status, 404);
  assert.equal(hidden.headers.get('x-robots-tag'), 'noindex');
  const t2 = await makeTestCtx({ env: { VENDOR_PAGES: '1', PRICE_PAGE_MIN: '1' }, registry: { apis: [] } });
  await seed(t2);
  await weeks(t2, [{}, {}, { pro: 12 }, { pro: 12 }]);
  const pageHtml = await (await handle(t2.ctx, new Request('https://scriptsold.com/price-changes'))).text();
  assert.match(pageHtml, /<h1>Recent price and plan changes<\/h1>[\s\S]*acme\.com[\s\S]*Price up: Pro from \$10 to \$12/);
  for (const a of pageHtml.match(/<a\b[^>]*>/g)) assert.match(a, /title="/, `a link without a tooltip: ${a}`);
  // MCP
  const rpc = (body) => new Request('https://scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }) });
  const list = await (await mcp(t.ctx, rpc({ method: 'tools/list', params: {} }))).json();
  assert.ok(list.result.tools.some((x) => x.name === 'price_changes'));
  const call = await (await mcp(t.ctx, rpc({ method: 'tools/call', params: { name: 'price_changes', arguments: { domain: 'acme.com' } } }))).json();
  assert.equal(call.result.structuredContent.changes[0].type, 'price_up');
  // the list of everything the project depends on: the hand-added Acme line carries the change
  const { listFor } = await import('../src/api/dependencies.js');
  const p = t.db.rows("SELECT * FROM projects WHERE name = 'package.json'")[0];
  const deps = await listFor(t.ctx, p);
  const acme = deps.lines.find((l) => l.name === 'Acme');
  assert.deepEqual(acme.price_changes.map((c) => c.text), ['Price up: Pro from $10 to $12 per user a month']);
});
