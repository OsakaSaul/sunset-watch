// Row 6135: the rebuilt Doomsday Check: findings first (records, status page, APIs being retired, the vendor's own
// pages), each with its link; "Closest to midnight" lists the most warning signs first and at most two healthy ones.
// No test reaches another site: the status feeds are stubbed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { readStatus, recordSentence, doomFrom, statusHosts } from '../src/lib/doomsday-findings.js';
import { doomsdayStatusJob, nextStatusDomains, SEED } from '../src/jobs/doomsday-status.js';
import { closestToMidnight } from '../src/api/doomsday.js';
import { makeTestCtx } from './helpers/ctx.js';

const DAY = 86400000;
function feed(t, byHost) {
  const seen = [];
  const prev = t.ctx.fetch;
  t.ctx.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.pathname === '/api/v2/incidents.json') {
      seen.push(u.host);
      const list = byHost[u.host];
      return list ? new Response(JSON.stringify({ incidents: list }), { status: 200 }) : new Response('no', { status: 404 });
    }
    return prev(url, init);
  };
  return seen;
}
const inc = (t, daysAgo, impact = 'minor', name = 'Elevated errors') => ({ id: `abc${daysAgo}`, name, impact, created_at: new Date(t.clock.now() - daysAgo * DAY).toISOString(), shortlink: `https://stspg.io/x${daysAgo}` });
async function stored(t, domain, kinds) {
  const signals = kinds.map((k, i) => ({ kind: k, date: `2026-11-0${i + 1}`, url: `https://records.example/${domain}/${i}`, text: k === 'layoff_notice' ? 'A CA layoff (WARN) notice dated 2026-11-01 was filed under the name X, Inc. covering 57 employees (matched by SEC CIK).' : 'The newest SEC Form D in our records was filed' }));
  await t.db.prepare('INSERT INTO vendor_risk (domain, name, warning_signs, checks_run, summary, signals_json, checked_at, tier) VALUES (?, ?, ?, 4, ?, ?, ?, ?)').bind(domain, domain, kinds.length, '', JSON.stringify(signals), t.clock.iso(), 'watch').run();
}
const get = (t, path) => handle(t.ctx, new Request(`https://scriptsold.com${path}`, { headers: { 'cf-connecting-ip': '203.0.113.7' } }));

test('row 6135: a status feed becomes counts for the last 30 days, the newest three with links', async () => {
  const t = await makeTestCtx();
  feed(t, { 'www.flystatus.com': [inc(t, 1, 'major', 'API down'), inc(t, 3), inc(t, 9, 'critical'), inc(t, 20), inc(t, 40)] });
  assert.deepEqual(statusHosts('fly.io'), ['status.fly.io', 'www.flystatus.com', 'flystatus.com']);
  const s = await readStatus(t.ctx, 'fly.io');
  assert.equal(s.host, 'www.flystatus.com');
  assert.equal(s.incidents_30d, 4);
  assert.equal(s.major_30d, 2);
  const items = JSON.parse(s.items_json);
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], { name: 'API down', date: new Date(t.clock.now() - DAY).toISOString().slice(0, 10), impact: 'major', url: 'https://stspg.io/x1' });
  // no feed anywhere: stored as "none found", not as zero incidents
  const none = await readStatus(t.ctx, 'quiet.example');
  assert.equal(none.host, null);
  assert.equal(none.incidents_30d, null);
});

test('row 6135: records read as plain sentences, never naming where they came from', () => {
  const s = recordSentence({ kind: 'layoff_notice', date: '2026-10-28', text: 'A CA layoff (WARN) notice ... covering 57 employees (matched by SEC CIK).' }, '2026-12-21');
  assert.equal(s, 'Layoff notice filed 2026-10-28, covering 57 employees');
  assert.equal(recordSentence({ kind: 'funding_gap', date: '2024-04-12' }, '2026-12-21'), 'No new funding filing since 2024-04-12 (983 days)');
  for (const k of ['layoff_8k', 'executive_departure', 'acquisition', 'changelog_silence', 'layoff_notice_same_name']) assert.doesNotMatch(recordSentence({ kind: k, date: '2026-01-02', text: 'SEC WARN EDGAR' }, '2026-12-21'), /SEC|WARN|EDGAR|Form D|signal/i);
});

test('row 6135: the meter counts a busy status page and an API being retired as warning signs', () => {
  const status = { host: 'status.x.com', page_url: 'https://status.x.com/', incidents_30d: 12, major_30d: 1, capped: 0, items_json: '[]' };
  const registry = { apis: [{ id: 'x-v1', name: 'X API v1', status: 'scheduled', date: '2027-06-01', hosts: ['api.x.com'], source: { url: 'https://x.com/notice' } }] };
  const d = doomFrom({ domain: 'x.com', name: 'X', row: null, status, pages: null, registry, today: '2026-12-21' });
  assert.equal(d.tier, 'at_risk');
  assert.equal(d.n, 2);
  assert.equal(d.findings[0].sign, true);
  assert.ok(d.findings.some((f) => f.text === 'X API v1: retirement announced for 2027-06-01' && f.url === 'https://x.com/notice'));
  assert.ok(d.findings.some((f) => f.text === 'Status page shows 12 incidents in the last 30 days, 1 of them major or critical' && f.url === 'https://status.x.com/'));
  // a calm status page is listed but is no sign
  const calm = doomFrom({ domain: 'y.com', name: 'Y', row: null, status: { ...status, incidents_30d: 2, major_30d: 0 }, pages: null, registry: { apis: [] }, today: '2026-12-21' });
  assert.equal(calm.tier, 'healthy');
  assert.equal(calm.findings.length, 1);
  assert.equal(calm.findings[0].sign, false);
  assert.equal(calm.checked.length, 4);
});

test('row 6135: the daily status job reads the seed first, a few a run, then only what is a day old', async () => {
  const t = await makeTestCtx({ env: { DOOMSDAY_STATUS: '1' } });
  assert.equal(await doomsdayStatusJob.due(t.ctx, { next_due_at: '2000-01-01T00:00:00.000Z' }), true);
  const off = await makeTestCtx();
  assert.equal(await doomsdayStatusJob.due(off.ctx, { next_due_at: '2000-01-01T00:00:00.000Z' }), false);
  const seen = feed(t, { 'www.stripestatus.com': [inc(t, 2)] });
  const first = await nextStatusDomains(t.ctx);
  assert.deepEqual(first, SEED.slice(0, 8));
  const r = await doomsdayStatusJob.run(t.ctx, { state_json: '{}' });
  assert.equal(r.read, 8);
  assert.equal(r.found, 1);
  assert.ok(seen.includes('www.stripestatus.com'));
  assert.deepEqual(await nextStatusDomains(t.ctx), SEED.slice(8, 16));
  assert.equal(t.db.rows("SELECT incidents_30d FROM doomsday_status WHERE domain = 'stripe.com'")[0].incidents_30d, 1);
});

test('row 6135: Closest to midnight lists the most warning signs first and at most two healthy ones', async () => {
  const t = await makeTestCtx();
  await stored(t, 'dropbox.com', ['layoff_notice', 'executive_departure']);
  await stored(t, 'stripe.com', ['funding_gap']);
  for (const d of ['twilio.com', 'mailgun.com', 'algolia.com', 'okta.com']) await stored(t, d, []);
  await t.db.prepare("INSERT INTO doomsday_status (domain, host, page_url, incidents_30d, major_30d, capped, items_json, checked_at) VALUES ('fly.io', 'status.fly.io', 'https://status.fly.io/', 12, 5, 0, '[]', ?)").bind(t.clock.iso()).run();
  await stored(t, 'fly.io', ['changelog_silence', 'acquisition']);
  const list = await closestToMidnight(t.ctx);
  assert.deepEqual(list.slice(0, 3).map((x) => x.domain), ['fly.io', 'dropbox.com', 'stripe.com']);
  assert.equal(list.filter((x) => x.doom.n === 0).length, 2);
  const html = await (await get(t, '/doomsday')).text();
  const mid = html.slice(html.indexOf('Closest to midnight'));
  assert.ok(mid.indexOf('fly.io') < mid.indexOf('dropbox.com') && mid.indexOf('dropbox.com') < mid.indexOf('stripe.com'));
  assert.match(html, /Closest to midnight/);
  // the result page leads with the findings, the layoff count kept, each with its link
  const page = await (await get(t, '/doomsday/dropbox.com')).text();
  assert.match(page, /What we found[\s\S]*Layoff notice filed 2026-11-01, covering 57 employees[\s\S]*records\.example\/dropbox\.com\/0/);
  assert.doesNotMatch(page, /SEC|WARN|Form D|signals/);
  const fly = await (await get(t, '/doomsday/fly.io')).text();
  assert.match(fly, /At risk[\s\S]*3 warning signs[\s\S]*Status page shows 12 incidents in the last 30 days, 5 of them major or critical/);
});

test('row 6135: the art goes to the assets, not to a result page', async () => {
  const t = await makeTestCtx();
  const r = await get(t, '/doomsday/art/clock.jpg');
  // the asset binding answers it (none in tests), never the result page of a domain called "art"
  assert.equal(r.status, 404);
  assert.equal(await r.text(), 'Not found');
});

test('row 6143: a records lookup that ran no check, with nothing else known, is "not checked", never healthy', async () => {
  const { doomFrom } = await import('../src/lib/doomsday-findings.js');
  const d = doomFrom({ domain: 'fly.io', name: 'fly.io', row: { warning_signs: null, checks_run: 0, signals_json: '[]', error: null }, status: null, pages: null, registry: [], today: '2026-12-21' });
  assert.equal(d.tier, 'unknown');
});
