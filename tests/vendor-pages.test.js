// Row 6055: the vendor page watch. Every vendor site here is a stub: no test reaches another site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { robotsRules, robotsAllows, mainText, diffLines, flagsOf, datesIn, inWindow, signOf, discoverPages, gzipText, gunzipText, graveyardVendors, pageSignOf } from '../src/lib/vendor-pages.js';
import { vendorPagesJob, nextStep, syncSites, discoverSite, checkPage } from '../src/jobs/vendor-pages.js';
import { tierOf, healthOf, vendorHealthFor } from '../src/lib/vendor-risk.js';
import { runTick } from '../src/jobs/tick.js';
import { makeTestCtx, addSubscriber } from './helpers/ctx.js';

const result = (pkgs) => JSON.stringify({ checked_at: '2026-12-01T00:00:00.000Z', items: pkgs.map(([eco, name]) => ({ key: `pkg:${eco}:${name}@1.0.0`, kind: 'package', eco, name, version: '1.0.0', status: 'ok' })), notes: [] });
async function watchedProject(t, email, pkgs) {
  const sid = await addSubscriber(t, email);
  const iso = t.clock.iso();
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, watched, created_at, updated_at) VALUES (?, 'manifest', 'package.json', '', '{}', ?, ?, 1, ?, ?)").bind(sid, result(pkgs), iso, iso, iso).run();
  return sid;
}

const page = (body, extra = '') => `<!doctype html><html><head><title>t</title><script>var x=1</script></head><body><nav>Home Docs Pricing</nav><main>${body}</main><footer>Copyright</footer>${extra}</body></html>`;
const filler = Array.from({ length: 12 }, (_, i) => `<p>Section ${i}: the API accepts JSON requests and returns JSON answers with clear error codes for every call.</p>`).join('');
const HOME = '<html><body><a href="/pricing">Pricing</a> <a href="https://docs.stripe.com/">Docs</a> <a href="/blog/changelog">Changelog</a> <a href="https://status.stripe.com">Status</a> <a href="https://other.example/pricing">Theirs</a><main>' + filler + '</main></body></html>';

// A tiny web: url -> { status, body, type } or a function; every request is counted.
function stubWeb(t, web) {
  const calls = [];
  t.ctx.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push(u);
    const a = typeof web[u] === 'function' ? web[u]() : web[u];
    if (!a) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
    return new Response(a.body ?? '', { status: a.status ?? 200, headers: { 'content-type': a.type || 'text/html; charset=utf-8' } });
  };
  return calls;
}

test('vendor pages: robots.txt rules for our agent, longest match wins, Allow wins a tie', () => {
  const r = robotsRules('User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: Googlebot\nDisallow: /');
  assert.equal(robotsAllows(r, 'https://x.example/docs'), true);
  assert.equal(robotsAllows(r, 'https://x.example/private/a'), false);
  assert.equal(robotsAllows(r, 'https://x.example/private/ok/b'), true);
  const mine = robotsRules('User-agent: *\nDisallow:\n\nUser-agent: scriptsold\nDisallow: /changelog');
  assert.equal(robotsAllows(mine, 'https://x.example/changelog'), false, 'a group naming us is used instead of *');
  assert.equal(robotsAllows(mine, 'https://x.example/pricing'), true);
  assert.equal(robotsAllows(robotsRules('User-agent: *\nDisallow: /*.pdf$'), 'https://x.example/a.pdf'), false);
  assert.equal(robotsAllows(robotsRules(''), 'https://x.example/anything'), true, 'no robots.txt: allowed');
});

test('vendor pages: main text drops scripts, navigation and footers; the diff lists added and removed lines', () => {
  const { text, scripts } = mainText(page('<h1>API changes</h1><p>Version 2 is live.</p><p>Fees &amp; limits</p>'));
  assert.equal(scripts, true);
  assert.equal(text, 'API changes\nVersion 2 is live.\nFees & limits');
  const d = diffLines('a line\nkept\nold line', 'kept\na line\nnew line');
  assert.deepEqual([d.added, d.removed], [['new line'], ['old line']], 'a moved line is no change');
});

test('vendor pages: flag words, dates and the sign they make', () => {
  assert.deepEqual(flagsOf('The v1 endpoints will be retired and removed'), ['retire', 'removed', 'version cutoff']);
  assert.deepEqual(flagsOf('We added a new dashboard'), []);
  assert.deepEqual(datesIn('Until March 31, 2027, then 2027-06-01 or 1 July 2027; around September 2027'), ['2027-06-01', '2027-03-31', '2027-07-01', '2027-09']);
  assert.equal(inWindow('2027-03-31', '2026-12-20'), true);
  assert.equal(inWindow('2025-01-01', '2026-12-20'), false, 'a past date is not news');
  assert.equal(inWindow('2029-01-01', '2026-12-20'), false, 'more than 18 months away');
  const s = signOf('docs', ['New SDK release notes', 'We will retire the v1 Charges API on March 31, 2027.'], '2026-12-20');
  assert.equal(s.text, 'Docs mention retiring on 2027-03-31');
  assert.equal(s.snippet, 'We will retire the v1 Charges API on March 31, 2027.');
  assert.equal(signOf('pricing', ['Starting February 2027, prices will increase for the Pro plan.'], '2026-12-20').text, 'Price page mentions a price increase on 2027-02');
  assert.equal(signOf('changelog', ['Released 2025-01-01: a new chart'], '2026-12-20'), null, 'an old date and no flag word: nothing');
  assert.equal(signOf('status', ['Scheduled maintenance on 2027-01-10'], '2026-12-20').text, 'Status page mentions a date on 2027-01-10');
});

test('vendor pages: the four pages are found from the home page links, on the vendor\'s own site only', () => {
  const found = discoverPages(HOME, 'https://stripe.com/', 'stripe.com');
  assert.deepEqual(found, { pricing: 'https://stripe.com/pricing', docs: 'https://docs.stripe.com/', changelog: 'https://stripe.com/blog/changelog', status: 'https://status.stripe.com/' });
  assert.deepEqual(discoverPages('<a href="https://other.example/pricing">Pricing</a>', 'https://x.example/', 'x.example'), {});
  assert.deepEqual(discoverPages('<a href="/api/auth/login?redirectTo=dashboard">Docs</a><a href="/persona/teams">Developers</a><a href="https://docs.x.example/">Start</a>', 'https://x.example/', 'x.example'), { docs: 'https://docs.x.example/' }, 'no sign-in links; a docs host beats link text');
});

test('vendor pages: the last text is kept gzipped; graveyard vendors come from official deprecation pages', async () => {
  const text = 'line one\nline two\n'.repeat(500);
  const z = await gzipText(text);
  assert.ok(z.length < text.length / 5);
  assert.equal(await gunzipText(z), text);
  const reg = { apis: [{ id: 'a', name: 'Old API', source: { url: 'https://dev.vendor.example/docs/deprecations', official: true } }, { id: 'b', name: 'Blog', source: { url: 'https://news.example/story', official: false } }, { id: 'c', name: 'C', source: { url: 'https://c.example/blog/goodbye', official: true } }] };
  assert.deepEqual(graveyardVendors(reg), [{ domain: 'vendor.example', name: 'Old API', url: 'https://dev.vendor.example/docs/deprecations', kind: 'docs' }]);
});

test('vendor pages (job): sync, find the pages, baseline, then a change that mentions retiring becomes a sign and a proposal', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1', VENDOR_ARCHIVE: '0' }, registry: { apis: [] } });
  await watchedProject(t, 'owner@example.com', [['npm', 'stripe']]);
  let docs = page(`<h1>Charges API</h1>${filler}`);
  const web = {
    'https://stripe.com/robots.txt': { body: 'User-agent: *\nDisallow: /blog/', type: 'text/plain' },
    'https://docs.stripe.com/robots.txt': { body: '', type: 'text/plain' },
    'https://status.stripe.com/robots.txt': { status: 503 },
    'https://stripe.com/': { body: HOME },
    'https://stripe.com/pricing': { body: page(`<h1>Plans</h1>${filler}`) },
    'https://docs.stripe.com/': () => ({ body: docs }),
  };
  const calls = stubWeb(t, web);
  assert.deepEqual(await nextStep(t.ctx, {}), { kind: 'sync' });
  assert.deepEqual(await syncSites(t.ctx), { vendors: 1, graveyard: 0, games: 0 });
  const step = await nextStep(t.ctx, { synced_at: t.clock.iso() });
  assert.equal(step.kind, 'discover');
  const d = await discoverSite(t.ctx, step.site);
  assert.equal(d.status, 'ok');
  assert.deepEqual(t.db.rows('SELECT kind, url FROM vendor_pages ORDER BY kind').map((r) => r.kind), ['changelog', 'docs', 'pricing', 'status']);
  const state = { synced_at: t.clock.iso() };
  const out = {};
  for (let i = 0; i < 4; i += 1) { const s = await nextStep(t.ctx, state); const r = await checkPage(t.ctx, s.page); out[r.kind] = r.status; }
  assert.deepEqual(out, { pricing: 'baseline', docs: 'baseline', changelog: 'skipped_robots', status: 'skipped_robots' }, 'robots.txt Disallow and an unreachable robots.txt are both skips');
  assert.ok(!calls.includes('https://stripe.com/blog/changelog') && !calls.includes('https://status.stripe.com/'), 'a blocked page is never requested');
  assert.equal(await nextStep(t.ctx, state), null, 'nothing more inside the week: one request per URL per week');
  // a week later the docs say the v1 API retires
  t.clock.days(8);
  docs = page(`<h1>Charges API</h1>${filler}<p>We will retire the v1 Charges API on March 31, 2027.</p>`);
  const later = { synced_at: t.clock.iso() };
  const res = [];
  for (let s = await nextStep(t.ctx, later); s; s = await nextStep(t.ctx, later)) res.push(await checkPage(t.ctx, s.page));
  const changed = res.find((r) => r.kind === 'docs');
  assert.equal(changed.status, 'changed');
  assert.equal(changed.sign.text, 'Docs mention retiring on 2027-03-31');
  assert.equal(res.find((r) => r.kind === 'pricing').status, 'unchanged');
  const ch = t.db.rows('SELECT meaningful, added_json, removed_json, sign_date FROM vendor_page_changes');
  assert.deepEqual(ch, [{ meaningful: 1, added_json: JSON.stringify(['We will retire the v1 Charges API on March 31, 2027.']), removed_json: '[]', sign_date: '2027-03-31' }]);
  assert.deepEqual(t.db.rows('SELECT domain, status, sign_text FROM graveyard_proposals'), [{ domain: 'stripe.com', status: 'pending', sign_text: 'Docs mention retiring on 2027-03-31' }], 'proposed for a person to approve, never published');
  // vendor health: the page sign alone makes the vendor "watch", with the line and "Last checked pages"
  const today = t.clock.iso().slice(0, 10);
  const proj = t.db.rows('SELECT id, result_json FROM projects');
  const vh = (await vendorHealthFor(t.ctx, proj, today))[proj[0].id][0];
  assert.equal(vh.tier, 'watch');
  assert.equal(vh.pages_checked, 2);
  assert.equal(vh.signals[0].label, 'Docs mention retiring on 2027-03-31');
  assert.equal(vh.signals[0].url, 'https://docs.stripe.com/');
  assert.match(vh.line, /watch, 1 warning sign \(Docs mention retiring on 2027-03-31\)/);
});

test('vendor pages (job): a page sign that moves a vendor into "at risk" sends the one email; tiers count it once', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1', VENDOR_ARCHIVE: '0' }, registry: { apis: [] } });
  await watchedProject(t, 'owner@example.com', [['npm', 'stripe']]);
  await t.db.prepare("INSERT INTO vendor_risk (domain, name, warning_signs, checks_run, summary, signals_json, checked_at, tier) VALUES ('stripe.com', 'Stripe', 1, 4, '', '[]', ?, 'watch')").bind(t.clock.iso()).run();
  let pricing = page(`<h1>Plans</h1>${filler}`);
  stubWeb(t, { 'https://stripe.com/robots.txt': { body: '', type: 'text/plain' }, 'https://stripe.com/': { body: '<a href="/pricing">Pricing</a>' + filler }, 'https://stripe.com/pricing': () => ({ body: pricing }) });
  await syncSites(t.ctx);
  await discoverSite(t.ctx, (await nextStep(t.ctx, { synced_at: t.clock.iso() })).site);
  const p1 = (await nextStep(t.ctx, { synced_at: t.clock.iso() })).page;
  assert.equal((await checkPage(t.ctx, p1)).status, 'baseline');
  t.clock.days(8);
  pricing = page(`<h1>Plans</h1>${filler}<p>From February 2027 prices will increase for every plan.</p>`);
  const r = await checkPage(t.ctx, (await nextStep(t.ctx, { synced_at: t.clock.iso() })).page);
  assert.equal(r.sign.text, 'Price page mentions a price increase on 2027-02');
  assert.equal(r.warned, 1);
  const mail = t.db.rows("SELECT payload_json FROM outbox WHERE kind = 'vendor_at_risk'");
  assert.equal(mail.length, 1);
  assert.equal(JSON.parse(mail[0].payload_json).signals[0].label, 'Price page mentions a price increase on 2027-02');
  assert.equal(t.db.rows("SELECT tier FROM vendor_risk")[0].tier, 'at_risk');
  // a second meaningful change is still one sign: no second email
  t.clock.days(8);
  await syncSites(t.ctx);   // the daily sync keeps the vendor live
  pricing = page(`<h1>Plans</h1>${filler}<p>From February 2027 prices will increase for every plan.</p><p>The Basic plan is discontinued.</p>`);
  const r2 = await checkPage(t.ctx, (await nextStep(t.ctx, { synced_at: t.clock.iso() })).page);
  assert.ok(r2.sign);
  assert.equal(r2.warned, 0);
  assert.equal(tierOf({ warning_signs: 1 }, '2026-12-20', await pageSignOf(t.ctx, 'stripe.com')), 'at_risk');
  assert.equal(t.db.rows("SELECT id FROM outbox WHERE kind = 'vendor_at_risk'").length, 1);
});

test('vendor pages (job): pages that need JavaScript or answer an error are skipped and the skip is recorded', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1', VENDOR_ARCHIVE: '0' }, registry: { apis: [] } });
  await watchedProject(t, 'owner@example.com', [['npm', 'stripe'], ['npm', 'twilio']]);
  stubWeb(t, {
    'https://stripe.com/robots.txt': { body: '', type: 'text/plain' }, 'https://twilio.com/robots.txt': { body: '', type: 'text/plain' },
    'https://stripe.com/': { body: '<a href="/pricing">Pricing</a><a href="/changelog">Changelog</a>' + filler },
    'https://stripe.com/pricing': { body: '<html><head><script src="app.js"></script></head><body><div id="root"></div></body></html>' },
    'https://stripe.com/changelog': { status: 403 },
    'https://twilio.com/': { body: '<html><body><div id="app"></div><script src="/bundle.js"></script></body></html>' },
  });
  await syncSites(t.ctx);
  const state = { synced_at: t.clock.iso() };
  const found = [];
  for (let s = await nextStep(t.ctx, state); s && s.kind === 'discover'; s = await nextStep(t.ctx, state)) found.push(await discoverSite(t.ctx, s.site));
  assert.deepEqual(found.map((f) => [f.domain, f.status]), [['stripe.com', 'ok'], ['twilio.com', 'needs_js']]);
  const st = [];
  for (let s = await nextStep(t.ctx, state); s; s = await nextStep(t.ctx, state)) st.push((await checkPage(t.ctx, s.page)).status);
  assert.deepEqual(st.sort(), ['skipped_http_403', 'skipped_needs_js']);
  assert.deepEqual(t.db.rows('SELECT status FROM vendor_pages ORDER BY kind').map((r) => r.status), ['skipped_http_403', 'skipped_needs_js']);
  const proj = t.db.rows('SELECT id, result_json FROM projects');
  const vh = (await vendorHealthFor(t.ctx, proj, t.clock.iso().slice(0, 10)))[proj[0].id];
  assert.deepEqual(vh.map((v) => [v.domain, v.pages_checked, v.tier]), [['stripe.com', 0, 'unknown'], ['twilio.com', 0, 'unknown']], 'a skipped page is not a checked page');
});

test('vendor pages (job): a run the platform stops mid-read leaves the page marked, so it waits a week instead of blocking', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1', VENDOR_ARCHIVE: '0' }, registry: { apis: [] } });
  await watchedProject(t, 'owner@example.com', [['npm', 'stripe']]);
  stubWeb(t, { 'https://stripe.com/robots.txt': { body: '', type: 'text/plain' }, 'https://stripe.com/': { body: '<a href="/pricing">Pricing</a><a href="/changelog">Changelog</a>' + filler } });
  await syncSites(t.ctx);
  const state = { synced_at: t.clock.iso() };
  await discoverSite(t.ctx, (await nextStep(t.ctx, state)).site);
  const first = (await nextStep(t.ctx, state)).page;
  t.ctx.fetch = async () => { throw new Error('exceeded CPU'); };
  await assert.doesNotReject(checkPage(t.ctx, first));
  t.ctx.fetch = () => new Promise(() => {});   // never answers: the platform would stop the run here
  const second = (await nextStep(t.ctx, state)).page;
  checkPage(t.ctx, second);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(t.db.rows(`SELECT status FROM vendor_pages WHERE id = ${second.id}`)[0].status, 'reading');
  assert.equal(await nextStep(t.ctx, state), null, 'both pages wait a week');
});

test('vendor pages (job): off with VENDOR_PAGES=0, and when on it runs inside the tick at most every 10 minutes', async () => {
  const off = await makeTestCtx({ registry: { apis: [] } });
  const row = { next_due_at: '2000-01-01T00:00:00.000Z', state_json: '{}' };
  assert.equal(await vendorPagesJob.due(off.ctx, row), false);
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1', VENDOR_ARCHIVE: '0' }, registry: { apis: [] } });
  await watchedProject(t, 'owner@example.com', [['npm', 'stripe']]);
  stubWeb(t, { 'https://stripe.com/robots.txt': { body: '', type: 'text/plain' }, 'https://stripe.com/': { body: '<a href="/pricing">Pricing</a>' + filler }, 'https://stripe.com/pricing': { body: page(`<h1>Plans</h1>${filler}`) } });
  const ran = [];
  for (let i = 0; i < 16; i += 1) { const out = await runTick(t.ctx); if (out['vendor-pages']) ran.push(Object.keys(out['vendor-pages']).filter((k) => k !== 'state')[0]); t.clock.minutes(5); }
  // row 6222: one run finds the pages and reads them (VENDOR_PAGES_BATCH steps a run), every 10 minutes at most
  assert.deepEqual(ran, ['synced', 'discovered', 'idle', 'idle', 'idle', 'idle', 'idle', 'idle', 'idle'].slice(0, ran.length));
  assert.ok(ran.length >= 3 && ran.length <= 9, `${ran.length} runs in 80 minutes`);
  assert.equal(t.db.rows("SELECT status FROM vendor_pages")[0].status, 'baseline');
  // health without any page sign keeps its old tiers
  assert.equal(healthOf({ domain: 'x.example', name: 'X' }, null, { today: '2026-12-20' }).tier, 'unknown');
});
