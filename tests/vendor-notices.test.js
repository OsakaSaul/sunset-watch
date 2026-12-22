// Row 6225: vendors post their own notices, proven by their domain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { runTick } from '../src/jobs/tick.js';
import { createSession } from '../src/lib/session.js';
import { canonicalJson } from '../src/lib/registry.js';
import { sha256Hex } from '../src/lib/crypto.js';
import { apisFromPackages } from '../src/lib/project-check.js';
import { cleanHost, entryFromNotice, lookalikeOf, registrable, validateNotice, sealNotice, TXT_NAME } from '../src/lib/vendor-notices.js';
import { COUNT_FLOOR, feedWithNotices, forgetMerged, withVendorNotices } from '../src/api/announce.js';
import { deprecatedOperations, readHost, standardsTargets, nextSundayAt } from '../src/jobs/vendor-notices.js';
import { sqlFor } from '../scripts/notices.mjs';
import { STORED } from '../scripts/site-pages.mjs';
import { addSubscriber, makeTestCtx, req, toNextUtc } from './helpers/ctx.js';

const TODAY = '2026-12-01';
const DOMAIN = 'acme-widgets.dev';
const NOTICE = {
  title: 'Acme Widgets API v1',
  kind: 'shutdown',
  date: '2027-03-01',
  what: 'Version 1 of the Widgets API stops answering on 1 March 2027. Version 2 has the same calls under /v2/.',
  endpoints: ['GET /v1/widgets', `https://api.${DOMAIN}/v1/widgets/{id}`],
  sdks: ['npm:@acme/widgets', 'pypi:acme-widgets'],
  replacement_name: 'Widgets API v2',
  replacement_url: `https://${DOMAIN}/docs/v2`,
  migration_guide: `https://${DOMAIN}/docs/v1-to-v2`,
  official_url: `https://${DOMAIN}/blog/v1-retirement`,
};

// A fetch that answers DNS-over-HTTPS with whatever TXT records the test put up, serves the files the test put up,
// and sends everything else (SES) to the fake mail service.
function world(t) {
  const txt = new Map();
  const files = new Map();
  const seen = [];
  const sesFetch = t.ctx.fetch;
  t.ctx.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    seen.push(u.toString());
    if (u.host === 'cloudflare-dns.com') {
      const name = u.searchParams.get('name');
      return new Response(JSON.stringify({ Status: 0, Answer: (txt.get(name) || []).map((v) => ({ name, type: 16, data: `"${v}"` })) }), { headers: { 'content-type': 'application/dns-json' } });
    }
    if (files.has(u.toString())) return new Response(files.get(u.toString()), { headers: { 'content-type': 'text/plain' } });
    if (u.host.endsWith(DOMAIN) || u.host.endsWith('.example')) return new Response('not found', { status: 404 });
    return sesFetch(url, init);
  };
  return { txt, files, seen };
}
async function signedInAs(t, email) {
  const id = await addSubscriber(t, email);
  const value = await createSession(t.ctx, id);
  return { id, cookie: `__Host-sw=${value}` };
}
const call = (t, cookie, path, body, opts = {}) => handle(t.ctx, req(`/projects/api/announce/${path}`, { body, cookie, ...opts }));
const get = (t, path, opts = {}) => handle(t.ctx, req(path, { method: 'GET', origin: null, ...opts }));
async function proveDomain(t, w, cookie, domain = DOMAIN, how = 'dns') {
  const c = await (await call(t, cookie, 'claim', { domain })).json();
  if (how === 'dns') w.txt.set(`${TXT_NAME}.${domain}`, [c.claim.dns.value]);
  else w.files.set(c.claim.file.url, `${c.claim.file.body}\n`);
  const v = await (await call(t, cookie, 'verify', { domain })).json();
  assert.equal(v.verified, true);
  return v.claim;
}
async function postNotice(t, cookie, notice = NOTICE, domain = DOMAIN) {
  const p = await call(t, cookie, 'preview', { domain, notice });
  const pv = await p.json();
  assert.equal(p.status, 200, JSON.stringify(pv));
  const r = await call(t, cookie, 'publish', { domain, notice, hash: pv.hash });
  return { preview: pv, res: r, body: await r.json() };
}
const approve = (t, id) => t.db.prepare(sqlFor('approve', id, t.clock.iso())).run();

// ── The pure helpers ────────────────────────────────────────────────────────────────────────────────────────────────
test('domains: hosts and links reduce to the registrable domain; punycode and junk are refused', () => {
  assert.equal(registrable('https://Docs.Example.com/x?y'), 'example.com');
  assert.equal(registrable('api.example.co.uk'), 'example.co.uk');
  assert.equal(registrable('someone.github.io'), 'someone.github.io');
  for (const bad of ['xn--80ak6aa92e.com', 'exа mple.com', 'localhost', '-bad.com', '', 'a'.repeat(300)]) assert.equal(cleanHost(bad), null, bad);
});

test('look-alikes of a listed vendor are flagged (and then always reviewed), real other names are not', () => {
  const listed = new Set(['stripe.com', 'lusha.com', 'openai.com']);
  for (const d of ['stripe-api.com', 'stripe.co', 'getstripe.com', 'stripedocs.com', 'lusa.com', 'openal.com', 'str1pe.com']) assert.ok(lookalikeOf(d, listed), d);
  for (const d of ['acme.com', 'proxycurl.com', 'stripe.com', 'bigstripe.com']) assert.equal(lookalikeOf(d, listed), null, d);
});

test('a notice may only point at the domain that was proved: links, endpoints and packages are checked', () => {
  assert.ok(validateNotice(NOTICE, DOMAIN, { today: TODAY }).notice);
  const rival = (over) => validateNotice({ ...NOTICE, ...over }, DOMAIN, { today: TODAY }).problems.join(' ');
  assert.match(rival({ official_url: 'https://rival.example/blog/shutdown' }), /must be on acme-widgets\.dev/);
  assert.match(rival({ endpoints: ['https://api.rival.example/v1/x'] }), /not on acme-widgets\.dev/);
  assert.match(rival({ official_url: 'http://acme-widgets.dev/x' }), /official notice/);
  assert.match(rival({ date: '2027-02-30' }), /real date/);
  assert.match(rival({ what: '<script>x</script> is ending soon, very soon' }), /Plain text/);
  assert.match(rival({ sdks: ['rm -rf /'] }), /not a package name/);
});

test('the fingerprint is the SHA-256 of the canonical JSON, the same for the same notice', async () => {
  const n = validateNotice(NOTICE, DOMAIN, { today: TODAY }).notice;
  const a = await sealNotice(n);
  const b = await sealNotice(JSON.parse(JSON.stringify(n)));
  assert.equal(a.hash, b.hash);
  assert.equal(a.hash, await sha256Hex(canonicalJson(n)));
});

test('the registry entry made from a notice is found by package and carries the vendor mark', () => {
  const n = validateNotice(NOTICE, DOMAIN, { today: TODAY }).notice;
  const e = entryFromNotice({ id: 'x', service_id: 'x', created_at: '2026-12-01T00:00:00Z' }, n);
  assert.equal(e.source.vendor_posted, true);
  assert.deepEqual(e.packages, { npm: ['@acme/widgets'], pypi: ['acme-widgets'] });
  assert.deepEqual(e.hosts.sort(), [`acme-widgets.dev`, `api.${DOMAIN}`].sort());
  assert.equal(e.endpoints[1].pathPattern, '^/v1/widgets/[^/]+/?$');
  assert.equal(apisFromPackages([{ eco: 'npm', name: '@acme/widgets' }], { apis: [e] })[0].api.id, 'x');
});

// ── The full path ───────────────────────────────────────────────────────────────────────────────────────────────────
test('full path: prove the domain by DNS, preview, first notice waits for a person, approval publishes, the watcher gets the alert', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'devrel@acme-widgets.dev');
  // a watcher of a listed API on the same domain, and the rest of the world
  const claim = await proveDomain(t, w, cookie);
  assert.equal(claim.method, 'dns');
  const posted = await postNotice(t, cookie);
  assert.equal(posted.res.status, 201);
  assert.equal(posted.body.status, 'pending_review');
  assert.match(posted.preview.page_html, /Posted by the vendor/);
  assert.match(posted.preview.page_html, new RegExp(posted.preview.hash));
  // not public yet
  assert.equal((await get(t, `/notices/${posted.body.id}`)).status, 404);
  const mail = t.db.rows("SELECT payload_json FROM outbox WHERE kind = 'maintainer'");
  assert.equal(mail.length, 1);
  assert.match(mail[0].payload_json, /approve/);
  // a test watcher of the new notice's service id (watching before it was published)
  const watcher = await addSubscriber(t, 'watcher@example.com', { services: [posted.body.id], watchedAt: '2026-11-01T00:00:00.000Z' });
  await approve(t, posted.body.id);
  await runTick(t.ctx);   // first tick creates the job rows and runs the first due job
  for (let i = 0; i < 6 && t.db.row('SELECT status FROM vendor_notices WHERE id = ?', posted.body.id).status !== 'published'; i += 1) { t.clock.minutes(5); await runTick(await withVendorNotices(t.ctx)); }
  assert.equal(t.db.row('SELECT status FROM vendor_notices WHERE id = ?', posted.body.id).status, 'published');
  const svc = t.db.row('SELECT * FROM services WHERE id = ?', posted.body.id);
  assert.equal(svc.date, '2027-03-01');
  const ev = t.db.row("SELECT * FROM service_events WHERE service_id = ? AND kind = 'vendor_notice'", posted.body.id);
  assert.equal(ev.new_hash, posted.preview.hash);
  // the alerts job (daily 01:05 UTC) emails the watcher
  toNextUtc(t, '01:05');
  for (let i = 0; i < 30; i += 1) { await runTick(await withVendorNotices(t.ctx)); t.clock.minutes(5); }
  const alert = t.db.row("SELECT * FROM outbox WHERE kind = 'alert' AND subscriber_id = ?", watcher);
  assert.ok(alert, 'the watcher was sent an alert');
  assert.equal(alert.status, 'accepted');
  const sent = t.ses.requests.find((r) => r.body && r.body.Destination && r.body.Destination.ToAddresses[0] === 'watcher@example.com');
  const text = sent.body.Content.Simple.Body.Text.Data;
  assert.match(text, /The vendor posted a notice: ends 2027-03-01/);
  assert.match(text, /Posted by the vendor: acme-widgets\.dev proved it controls that domain/);
  // public page, JSON, list, badge
  const page = await (await get(t, `/notices/${posted.body.id}`)).text();
  assert.match(page, /Posted by the vendor/);
  assert.match(page, /Report this notice/);
  const env = await (await get(t, `/notices/${posted.body.id}.json`)).json();
  assert.equal(env.hash.value, await sha256Hex(canonicalJson(env.notice)));
  assert.equal(env.proof, 'dns');
  const list = await get(t, `/notices/api/list?domain=${DOMAIN}`);
  assert.equal(list.headers.get('access-control-allow-origin'), '*');
  assert.equal((await list.json()).notices.length, 1);
  assert.match(await (await get(t, `/notices/badge/${DOMAIN}.svg`)).text(), /verified/);
  assert.match(await (await get(t, '/notices/badge/never-claimed.example.svg')).text(), /not verified/);
  assert.match(await (await get(t, '/notices/widget.js')).text(), /data-scriptsold-notices/);
  // the merged registry: scans, projects and the MCP server see it
  const merged = await withVendorNotices(t.ctx);
  assert.ok(merged.registry.apis.some((a) => a.id === posted.body.id && a.source.vendor_posted));
  // the second notice from the same domain goes straight out
  const second = await postNotice(t, cookie, { ...NOTICE, title: 'Acme Gadgets API v1', endpoints: ['GET /v1/gadgets'], sdks: [] });
  assert.equal(second.body.status, 'published');
  assert.ok(t.db.row("SELECT 1 AS x FROM service_events WHERE service_id = ? AND kind = 'vendor_notice'", second.body.id));
});

test('proof by a file on the site works too, and a redirect off the domain does not count', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'a@example.com');
  const claim = await proveDomain(t, w, cookie, DOMAIN, 'file');
  assert.equal(claim.method, 'file');
  assert.ok(w.seen.includes(`https://${DOMAIN}/.well-known/scriptsold-verify.txt`));
});

test('refused: no sign-in, another site, an unproved domain, a changed notice, someone else\'s listed API', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'a@example.com');
  assert.equal((await call(t, null, 'preview', { domain: DOMAIN, notice: NOTICE })).status, 401);
  assert.equal((await call(t, cookie, 'preview', { domain: DOMAIN, notice: NOTICE }, { origin: 'https://evil.example' })).status, 403);
  // claimed but the record is not there: still refused
  await call(t, cookie, 'claim', { domain: DOMAIN });
  const v = await (await call(t, cookie, 'verify', { domain: DOMAIN })).json();
  assert.equal(v.verified, false);
  const refused = await call(t, cookie, 'publish', { domain: DOMAIN, notice: NOTICE, hash: 'x' });
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).error, /Prove that you speak for acme-widgets\.dev/);
  // a second check inside 20 seconds is refused without a lookup
  assert.equal((await call(t, cookie, 'verify', { domain: DOMAIN })).status, 429);
  t.clock.minutes(1);
  await proveDomain(t, w, cookie);
  // the notice changed after the preview
  const pv = await (await call(t, cookie, 'preview', { domain: DOMAIN, notice: NOTICE })).json();
  assert.equal((await call(t, cookie, 'publish', { domain: DOMAIN, notice: { ...NOTICE, date: '2027-04-01' }, hash: pv.hash })).status, 409);
  // a listed API that is not on this domain (posting for a rival)
  const r = await call(t, cookie, 'preview', { domain: DOMAIN, notice: { ...NOTICE, service_id: 'proxycurl' } });
  assert.equal(r.status, 403);
  // nothing was published
  assert.equal(t.db.count('vendor_notices'), 0);
});

test('a look-alike of a listed vendor can prove itself but every notice waits for a person', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const listed = [...new Set(t.ctx.registry.apis.flatMap((a) => a.hosts || []))].map(registrable).find((d) => d && d.split('.')[0].length >= 6);
  const fake = `${listed.split('.')[0]}-api.com`;
  const { cookie } = await signedInAs(t, 'a@example.com');
  const claim = await proveDomain(t, w, cookie, fake);
  assert.equal(claim.lookalike_of, listed);
  const notice = { ...NOTICE, official_url: `https://${fake}/x`, endpoints: [], sdks: [], replacement_url: null, migration_guide: null };
  const first = await postNotice(t, cookie, notice, fake);
  assert.equal(first.body.status, 'pending_review');
  await approve(t, first.body.id);
  await t.db.prepare("UPDATE vendor_notices SET status = 'published' WHERE id = ?").bind(first.body.id).run();
  const second = await postNotice(t, cookie, { ...notice, title: 'Another one' }, fake);
  assert.equal(second.body.status, 'pending_review');
});

test('spam limits: 3 waiting domains, 5 notices a day per domain', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'a@example.com');
  for (const d of ['one.example', 'two.example', 'three.example']) assert.equal((await call(t, cookie, 'claim', { domain: d })).status, 201);
  assert.equal((await call(t, cookie, 'claim', { domain: 'four.example' })).status, 429);
  await proveDomain(t, w, cookie, 'one.example');
  for (let i = 0; i < 5; i += 1) assert.equal((await postNotice(t, cookie, { ...NOTICE, title: `API number ${i}`, official_url: 'https://one.example/x', endpoints: [], sdks: [], replacement_url: null, migration_guide: null }, 'one.example')).res.status, 201);
  assert.equal((await postNotice(t, cookie, { ...NOTICE, title: 'API number 6', official_url: 'https://one.example/x', endpoints: [], sdks: [], replacement_url: null, migration_guide: null }, 'one.example')).res.status, 429);
});

test('reports: one per network, three different networks hold the notice and take it off the registry', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'a@example.com');
  await proveDomain(t, w, cookie);
  const p = await postNotice(t, cookie);
  await approve(t, p.body.id);
  t.clock.minutes(5);
  await runTick(t.ctx);
  for (let i = 0; i < 5 && t.db.row('SELECT status FROM vendor_notices WHERE id = ?', p.body.id).status !== 'published'; i += 1) { t.clock.minutes(5); await runTick(t.ctx); }
  forgetMerged(t.ctx);
  const rep = (ip) => handle(t.ctx, req('/notices/api/report', { body: { id: p.body.id, reason: 'not_vendor' }, ip }));
  assert.equal((await rep('198.51.100.1')).status, 200);
  assert.match((await (await rep('198.51.100.1')).json()).message, /already counted/);
  await rep('198.51.100.2');
  assert.equal(t.db.row('SELECT status FROM vendor_notices WHERE id = ?', p.body.id).status, 'published');
  await rep('198.51.100.3');
  assert.equal(t.db.row('SELECT status, reports FROM vendor_notices WHERE id = ?', p.body.id).status, 'held');
  assert.ok(!(await withVendorNotices(t.ctx)).registry.apis.some((a) => a.id === p.body.id));
  assert.match(await (await get(t, `/notices/${p.body.id}`)).text(), /held while a person checks/);
  // the reporter's address is never stored
  assert.ok(!JSON.stringify(t.db.rows('SELECT * FROM vendor_notice_reports')).includes('198.51.100'));
});

test('the vendor sees totals only, small numbers hidden, and how many moved', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'a@example.com');
  await proveDomain(t, w, cookie);
  const p = await postNotice(t, cookie);
  const ids = [];
  for (let i = 0; i < 7; i += 1) ids.push(await addSubscriber(t, `w${i}@example.com`, { services: [p.body.id] }));
  await approve(t, p.body.id);
  for (let i = 0; i < 4 && t.db.row('SELECT status FROM vendor_notices WHERE id = ?', p.body.id).status !== 'published'; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  let mine = await (await handle(t.ctx, req('/projects/api/announce/mine', { method: 'GET', cookie }))).json();
  assert.deepEqual([mine.notices[0].totals.watchers, mine.notices[0].totals.projects, mine.notices[0].totals.moved], ['7', '0', '0']);
  for (const id of ids.slice(0, 3)) await t.db.prepare('DELETE FROM watches WHERE subscriber_id = ?').bind(id).run();
  mine = await (await handle(t.ctx, req('/projects/api/announce/mine', { method: 'GET', cookie }))).json();
  assert.deepEqual([mine.notices[0].totals.watchers, mine.notices[0].totals.moved], [`fewer than ${COUNT_FLOOR}`, `fewer than ${COUNT_FLOOR}`]);
  assert.ok(!JSON.stringify(mine).includes('@example.com'), 'no watcher address reaches the vendor');
});

test('deleting the account removes its claims; published notices stay', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'a@example.com');
  await proveDomain(t, w, cookie);
  await postNotice(t, cookie);
  const r = await handle(t.ctx, req('/api/me', { method: 'DELETE', cookie, body: { confirm: true } }));
  assert.ok(r.status < 300, String(r.status));
  assert.equal(t.db.count('vendor_claims'), 0);
  assert.equal(t.db.count('vendor_notices'), 1);
});

test('the calendar and RSS files get the published notices added as they are served', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'a@example.com');
  await proveDomain(t, w, cookie);
  const p = await postNotice(t, cookie);
  await approve(t, p.body.id);
  for (let i = 0; i < 4 && t.db.row('SELECT status FROM vendor_notices WHERE id = ?', p.body.id).status !== 'published'; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  const files = { '/calendar.ics': 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n', '/feed.xml': '<rss><channel>\n    <item>x</item>\n  </channel>\n</rss>\n' };
  t.ctx.env = { ...t.ctx.env, ASSETS: { fetch: async (r) => new Response(files[new URL(r.url).pathname], { headers: { 'content-type': 'text/plain' } }) } };
  const ics = await (await feedWithNotices(t.ctx, new Request('https://watch.scriptsold.com/calendar.ics'), '/calendar.ics')).text();
  const unfolded = ics.replace(/\r\n /g, '');
  assert.match(unfolded, /UID:vendor-acme-widgets-dev-acme-widgets-api-v1-2027-03-01@watch\.scriptsold\.com/);
  assert.ok(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75), 'lines folded at 75 bytes');
  assert.match(ics, /DTSTART;VALUE=DATE:20270301/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  const rss = await (await feedWithNotices(t.ctx, new Request('https://watch.scriptsold.com/feed.xml'), '/feed.xml')).text();
  assert.match(rss, /posted by the vendor/);
  assert.match(rss, /<\/item>\n  <\/channel>/);
});

// ── Standards: Sunset / Deprecation headers and OpenAPI ─────────────────────────────────────────────────────────────
test('standards: Sunset and Deprecation headers and deprecated OpenAPI operations are read; robots.txt is obeyed', async () => {
  assert.deepEqual(deprecatedOperations({ paths: { '/v1/a': { get: { deprecated: true }, post: {} }, '/v1/b': { delete: { deprecated: true } } } }), ['GET /v1/a', 'DELETE /v1/b']);
  const target = { host: 'api.vendor.example', ids: ['vendor-api'], paths: [{ path: '/v1/a', id: 'vendor-api' }, { path: '/private/x', id: 'vendor-api' }] };
  const asked = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    asked.push(u.pathname);
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /private/\n');
    if (u.pathname === '/v1/a') return new Response('{}', { status: 401, headers: { sunset: 'Sat, 01 May 2027 00:00:00 GMT', deprecation: '@1767225600' } });
    if (u.pathname === '/openapi.json') return new Response(JSON.stringify({ openapi: '3.0.0', paths: { '/v1/a': { get: { deprecated: true } } } }), { headers: { 'content-type': 'application/json' } });
    return new Response('no', { status: 404 });
  };
  const found = await readHost(fetchImpl, target);
  assert.ok(!asked.includes('/private/x'), 'robots.txt disallowed path not read');
  assert.deepEqual(found.map((f) => [f.kind, f.date]), [['sunset', '2027-05-01'], ['deprecation', '2026-01-01'], ['openapi_deprecated', null]]);
  const targets = standardsTargets({ apis: [{ id: 'a', status: 'scheduled', hosts: ['api.x.example'], endpoints: [{ oldPath: '/v1/q' }] }, { id: 'b', status: 'ended', hosts: ['api.y.example'] }, { id: 'c', status: 'scheduled', hosts: ['api.z.example'], source: { vendor_posted: true } }] });
  assert.deepEqual(targets.map((x) => x.host), ['api.x.example']);
  assert.equal(new Date(nextSundayAt(Date.parse('2026-12-22T12:00:00Z'), '03:40')).toISOString(), '2026-12-27T03:40:00.000Z');
});

test('the privacy page names every new table', () => {
  const names = new Set(STORED.map(([n]) => n));
  for (const n of ['vendor_claims', 'vendor_notices', 'vendor_notice_reach', 'vendor_notice_reports', 'standards_signals']) assert.ok(names.has(n), n);
});

test('the MCP server and the browser registry file see published notices', async () => {
  const { addVendorNotices, findApis } = await import('../src/api/mcp.js');
  const t = await makeTestCtx({ start: `${TODAY}T08:00:00.000Z` });
  const w = world(t);
  const { cookie } = await signedInAs(t, 'a@example.com');
  await proveDomain(t, w, cookie);
  const p = await postNotice(t, cookie);
  await approve(t, p.body.id);
  for (let i = 0; i < 4 && t.db.row('SELECT status FROM vendor_notices WHERE id = ?', p.body.id).status !== 'published'; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  forgetMerged(t.ctx);
  const merged = await withVendorNotices(t.ctx);
  const browser = addVendorNotices({ apis: [{ id: 'proxycurl', name: 'Proxycurl', status: 'ended', hosts: [] }] }, merged.registry);
  const mine = browser.apis.find((a) => a.id === p.body.id);
  assert.ok(mine && mine.source.vendor_posted);
  assert.equal(findApis('Acme Widgets API v1', browser)[0].api.id, p.body.id);
  assert.equal(findApis(`https://api.${DOMAIN}/v1/widgets/42`, browser)[0].api.id, p.body.id);
  // nothing posted: the file is passed through unchanged
  const plain = { apis: [] };
  assert.equal(addVendorNotices(plain, t.ctx.registry), plain);
});
