// Row 6222: the dated evidence archive: normalising, the hash chain, classifying changes, a changelog gone quiet, and the
// weekly job writing records and events inside the free plan's per-run limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, chainOf, verifyChain, classifyChange, changelogSilence, changelogLatest, planPrices, pricesIn, eventText, storeMode, GENESIS } from '../src/lib/vendor-archive.js';
import { discoverPages, gunzipText } from '../src/lib/vendor-pages.js';
import { vendorPagesJob, nextStep, syncSites, syncList, checkPage } from '../src/jobs/vendor-pages.js';
import { VENDOR_ARCHIVE_LIST } from '../src/generated/vendor-archive-list.js';
import { vendorArchiveList, generatedVendorListModule, cleanDomain } from '../scripts/vendor-archive-list.mjs';
import { readFileSync } from 'node:fs';
import { makeTestCtx, addSubscriber } from './helpers/ctx.js';

const TODAY = '2026-12-22';

test('archive: normalising drops copyright years, "minutes ago", uptime figures and cookie lines, keeps the words', () => {
  const t = ['Pro plan', '$29 / month', '© 2026 Acme Inc.', 'Updated 3 minutes ago', '99.98% uptime over 90 days', 'We use cookies to improve your visit', '1,204', 'Effective January 1, 2027'].join('\n');
  assert.equal(normalise(t), 'Pro plan\n$29 / month\nEffective January 1, 2027');
});

test('archive: each record chains to the one before; changing or removing an old record breaks the chain', async () => {
  const rows = [];
  let prev = GENESIS;
  for (const [i, sha] of ['a'.repeat(64), 'b'.repeat(64), null].entries()) {
    const r = { id: i + 1, domain: 'acme.com', kind: 'pricing', url: 'https://acme.com/pricing', read_at: `2026-12-0${i + 1}T00:00:00.000Z`, status: sha ? 'changed' : 'skipped_http_403', sha256: sha, prev_chain: prev };
    r.chain = await chainOf(r);
    prev = r.chain;
    rows.push(r);
  }
  assert.deepEqual(await verifyChain(rows), { ok: true, count: 3, broken_at: null });
  const edited = rows.map((r) => ({ ...r }));
  edited[1].sha256 = 'c'.repeat(64);
  assert.deepEqual(await verifyChain(edited), { ok: false, count: 3, broken_at: 2 });
  assert.deepEqual(await verifyChain([rows[0], rows[2]]), { ok: false, count: 2, broken_at: 3 }, 'a removed record is seen');
});

test('archive: prices by plan, read from the plan name above the amount', () => {
  assert.deepEqual(pricesIn('$1,200.50 per year and €9/mo'), [{ amount: 1200.5, currency: 'USD', period: 'year' }, { amount: 9, currency: 'EUR', period: 'month' }]);
  const p = planPrices('Starter\n$9 / month\nFor small teams\nPro\n$29 / month\nEnterprise\nContact sales');
  assert.deepEqual([...p].map(([k, v]) => [k, v.amounts]), [['Starter', [9]], ['Pro', [29]]]);
});

test('archive: a price up, a price down and a removed plan, each with its confidence', () => {
  const old = 'Starter\n$9 / month\nPro\n$29 / month\nTeam\n$79 / month\nAll plans include SSL.';
  const now = 'Starter\n$9 / month\nPro\n$39 / month\nTeam\n$69 / month\nAll plans include SSL.'.replace('Team\n$69 / month\n', '');
  const ev = classifyChange('pricing', old, now, TODAY);
  assert.deepEqual(ev.map((e) => [e.type, e.confidence]), [['price_up', 'high'], ['plan_removed', 'medium']]);
  assert.equal(eventText(ev[0]), 'Price up: Pro from $29 to $39 a month');
  const down = classifyChange('pricing', old, old.replace('$79', '$59'), TODAY);
  assert.deepEqual(down.map((e) => [e.type, e.confidence, e.detail.from, e.detail.to]), [['price_down', 'high', 79, 59]]);
});

test('archive: a free plan that disappears, and a free allowance that goes down, are free plan cuts', () => {
  const old = 'Free\n$0 / month\n10,000 requests a month free\nPro\n$29 / month';
  assert.deepEqual(classifyChange('pricing', old, 'Pro\n$29 / month\nStarter\n$9 / month', TODAY).filter((e) => e.type === 'free_plan_cut').map((e) => e.confidence), ['medium']);
  const cut = classifyChange('pricing', old, old.replace('10,000 requests', '1,000 requests'), TODAY);
  assert.deepEqual(cut.map((e) => [e.type, e.detail.what]), [['free_plan_cut', 'A free allowance went down']]);
});

test('archive: retiring with a date is high, without a date medium, a bare "removed" low (kept, never shown)', () => {
  const base = 'Charges API\nThe API accepts JSON.';
  assert.deepEqual(classifyChange('docs', base, `${base}\nWe will retire the v1 Charges API on March 31, 2027.`, TODAY).map((e) => [e.type, e.confidence, e.date]), [['retiring', 'high', '2027-03-31']]);
  assert.deepEqual(classifyChange('changelog', base, `${base}\nThe legacy webhooks are deprecated.`, TODAY).map((e) => e.confidence), ['medium']);
  assert.deepEqual(classifyChange('docs', base, `${base}\nWe removed the old example.`, TODAY).map((e) => e.confidence), ['low']);
  assert.deepEqual(classifyChange('status', base, `${base}\nWe will retire it on March 31, 2027.`, TODAY), [], 'a status page is never classified');
});

test('archive: terms changed, high when the new text names its effective date', () => {
  const old = 'You may cancel at any time and we will refund the unused part of your plan.\nWe may change these terms with 30 days notice to you by email.';
  const now = 'You may cancel at any time; fees already paid are not refunded under any circumstance.\nWe may change these terms with 7 days notice posted on this page only.\nThese terms are effective as of February 1, 2027 for every account.';
  const ev = classifyChange('terms', old, now, TODAY);
  assert.deepEqual(ev.map((e) => [e.type, e.confidence, e.date]), [['terms_changed', 'high', '2027-02-01']]);
  assert.deepEqual(classifyChange('terms', old, old.replace('30 days', '31 days'), TODAY).map((e) => e.confidence), ['low'], 'one small edit is low');
});

test('archive: a changelog with no new dated entry for 60 or 120 days; one event per newest date', () => {
  const log = ['2026-08-01 New export', '2026-07-12 Faster search', 'June 3, 2026 Teams', 'May 2026 Roles', '2026-04-02 Launch'].join('\n');
  assert.deepEqual(changelogLatest(log, TODAY), { latest: '2026-08-01', dates: 5, days: 143 });
  assert.deepEqual(changelogSilence(log, TODAY), { type: 'changelog_silent_120', confidence: 'high', key: 'changelog_silent_120:2026-08-01', date: '2026-08-01', detail: { latest: '2026-08-01', days: 143, dates: 5 } });
  assert.equal(changelogSilence(log, '2026-10-05').type, 'changelog_silent_60');
  assert.equal(changelogSilence(log, '2026-09-01'), null);
  assert.equal(changelogSilence('Our story since 2026-01-05', TODAY).confidence, 'low', 'one date may be any page');
  assert.equal(changelogSilence('Released 2027-05-01 next year', TODAY), null, 'a future date is not an entry');
});

test('archive: what a record keeps: whole text first and on a change, the changelog its added lines, the status page nothing', () => {
  assert.deepEqual(['pricing', 'terms', 'docs', 'changelog', 'status'].map((k) => [storeMode(k, true), storeMode(k, false)]), [['full', 'full'], ['full', 'full'], ['full', 'full'], ['full', 'diff'], ['none', 'none']]);
});

test('archive: the terms page is found from the home page links (not privacy or cookies)', () => {
  const html = '<a href="/privacy">Privacy</a><a href="/legal/cookies">Cookies</a><a href="/legal/terms-of-service">Terms of Service</a><a href="/pricing">Pricing</a>';
  const f = discoverPages(html, 'https://acme.com/', 'acme.com');
  assert.equal(f.terms, 'https://acme.com/legal/terms-of-service');
  assert.equal(f.pricing, 'https://acme.com/pricing');
});

test('archive list: about 1,600 vendors, the 500 well-known first, one per name, the committed module current', () => {
  const l = vendorArchiveList();
  assert.ok(l.length >= 1400 && l.length <= 1800, `${l.length} vendors`);
  assert.equal(l[0].domain, 'stripe.com');
  assert.equal(new Set(l.map((v) => v.domain.split('.')[0])).size, l.length, 'one vendor per name');
  assert.equal(cleanDomain('https://www.Docs.Example.co.uk/x'), null, 'two-part suffixes are left out');
  assert.equal(cleanDomain('api.github.io'), null);
  assert.equal(readFileSync(new URL('../src/generated/vendor-archive-list.js', import.meta.url), 'utf8'), generatedVendorListModule(l), 'run npm run build');
  assert.equal(VENDOR_ARCHIVE_LIST.length, l.length);
});

// ── The job ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const page = (body) => `<!doctype html><html><head><title>t</title><script>var x=1</script></head><body><nav>Home</nav><main>${body}</main><footer>© 2026 Acme</footer></body></html>`;
const filler = Array.from({ length: 10 }, (_, i) => `<p>Section ${i}: every plan includes the API, webhooks and email support for your whole team.</p>`).join('');
function stubWeb(t, web) {
  t.ctx.fetch = async (url) => {
    const a = typeof web[String(url)] === 'function' ? web[String(url)]() : web[String(url)];
    if (!a) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
    return new Response(a.body ?? '', { status: a.status ?? 200, headers: { 'content-type': a.type || 'text/html; charset=utf-8' } });
  };
}
async function project(t, pkg) {
  const sid = await addSubscriber(t, 'owner@example.com');
  const iso = t.clock.iso();
  const result = JSON.stringify({ checked_at: iso, items: [{ key: `pkg:npm:${pkg}@1.0.0`, kind: 'package', eco: 'npm', name: pkg, version: '1.0.0', status: 'ok' }], notes: [] });
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, watched, created_at, updated_at) VALUES (?, 'manifest', 'package.json', '', '{}', ?, ?, 1, ?, ?)").bind(sid, result, iso, iso, iso).run();
}

test('archive (job): every reading is a chained record; text kept only on a change; a price rise waits for a second reading (row 6259)', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1', VENDOR_ARCHIVE: '0' }, registry: { apis: [] } });
  await project(t, 'stripe');
  let pricing = page(`<h2>Starter</h2><p>$9 / month</p><h2>Pro</h2><p>$29 / month</p>${filler}`);
  stubWeb(t, {
    'https://stripe.com/robots.txt': { body: '', type: 'text/plain' },
    'https://stripe.com/': { body: `<a href="/pricing">Pricing</a><a href="/legal/terms">Terms</a><a href="/changelog">Changelog</a><main>${filler}</main>` },
    'https://stripe.com/pricing': () => ({ body: pricing }),
    'https://stripe.com/legal/terms': { status: 403 },
    'https://stripe.com/changelog': { body: page(`<h2>2026-08-01</h2><p>New export for every account and team.</p><h2>2026-07-01</h2><p>Faster search.</p><h2>2026-06-01</h2><p>Roles.</p><h2>2026-05-01</h2><p>SSO.</p><h2>2026-04-01</h2><p>Launch.</p>${filler}`) },
  });
  await syncSites(t.ctx);
  const state = { synced_at: t.clock.iso() };
  t.db.resetStats();
  const run1 = await vendorPagesJob.run(t.ctx, { state_json: JSON.stringify(state) });
  assert.equal(run1.discovered.length, 1);
  assert.deepEqual(run1.pages.map((p) => [p.kind, p.status]).sort(), [['changelog', 'baseline'], ['pricing', 'baseline'], ['terms', 'skipped_http_403']]);
  assert.ok(t.db.stats.queries <= 45, `${t.db.stats.queries} D1 queries in one run (free plan: 50)`);
  assert.deepEqual(run1.pages.find((p) => p.kind === 'changelog').events, [{ type: 'changelog_silent_120', confidence: 'high', shown: 1, date: '2026-08-01' }]);
  // a week later: the pricing page raises Pro, the copyright line changes (not a change), the changelog is the same
  t.clock.days(8);
  pricing = page(`<h2>Starter</h2><p>$9 / month</p><h2>Pro</h2><p>$39 / month</p>${filler}`).replace('© 2026', '© 2027');
  const run2 = await vendorPagesJob.run(t.ctx, { state_json: JSON.stringify({ synced_at: t.clock.iso() }) });
  assert.deepEqual(run2.pages.map((p) => [p.kind, p.status]).sort(), [['changelog', 'unchanged'], ['pricing', 'changed'], ['terms', 'skipped_http_403']]);
  const recs = t.db.rows('SELECT * FROM vendor_archive ORDER BY id');
  assert.equal(recs.length, 6);
  assert.deepEqual(recs.map((r) => [r.kind, r.status, r.store]), [['pricing', 'baseline', 'full'], ['terms', 'skipped_http_403', 'none'], ['changelog', 'baseline', 'full'], ['pricing', 'changed', 'full'], ['terms', 'skipped_http_403', 'none'], ['changelog', 'unchanged', 'none']]);
  assert.equal(recs.filter((r) => r.store !== 'none').length, 3, 'two baselines and one change keep text; unchanged and skipped readings keep only the hash');
  assert.deepEqual(await verifyChain(recs), { ok: true, count: 6, broken_at: null });
  assert.match(await gunzipText(recs.find((r) => r.status === 'changed').text_gz), /\$39 \/ month/);
  const ev = t.db.rows('SELECT type, confidence, shown FROM vendor_archive_events ORDER BY id');
  // row 6259: one reading is not enough for a price change: the old price was read once, the new one once
  assert.deepEqual(ev, [{ type: 'changelog_silent_120', confidence: 'high', shown: 1 }], 'the quiet changelog is counted once, not every week; the rise is not shown yet');
});

test('archive (job): the list is written in parts once a week; listed vendors are read with no project; a baseline from before row 6222 is no change', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1' }, registry: { apis: [] } });
  let state = { synced_at: t.clock.iso() };
  assert.deepEqual(await nextStep(t.ctx, state), { kind: 'list', from: 0 });
  let runs = 0;
  do { const r = await vendorPagesJob.run(t.ctx, { state_json: JSON.stringify(state) }); state = r.state; runs += 1; } while (state.list_i);
  assert.equal(runs, Math.ceil(VENDOR_ARCHIVE_LIST.length / 250));
  assert.equal(t.db.rows('SELECT count(*) AS n FROM vendor_sites WHERE listed = 1')[0].n, VENDOR_ARCHIVE_LIST.length);
  assert.equal((await nextStep(t.ctx, state)).kind, 'discover', 'then the home pages');
  assert.equal(await syncList(t.ctx, VENDOR_ARCHIVE_LIST.length - 1), 0);
  // an old baseline (hashed before normalising) whose words did not change
  const iso = t.clock.iso();
  await t.db.prepare("INSERT INTO vendor_pages (domain, kind, url, found_via, added_at, checked_at, status, hash, text_gz, text_chars) VALUES ('stripe.com', 'pricing', 'https://stripe.com/pricing', 'home page link', ?, ?, 'baseline', 'old', ?, 10)")
    .bind(iso, iso, await (await import('../src/lib/vendor-pages.js')).gzipText(`Pro\n$29 / month\n${[1, 2, 3, 4, 5, 6].map((i) => `Point ${i}: every plan includes the API, webhooks and support for your whole team.`).join('\n')}\n© 2026 Acme`)).run();
  stubWeb(t, { 'https://stripe.com/robots.txt': { body: '' }, 'https://stripe.com/pricing': { body: page(`<h2>Pro</h2><p>$29 / month</p>${[1, 2, 3, 4, 5, 6].map((i) => `<p>Point ${i}: every plan includes the API, webhooks and support for your whole team.</p>`).join('')}`) } });
  const p = t.db.rows("SELECT * FROM vendor_pages WHERE domain = 'stripe.com'")[0];
  const r = await checkPage(t.ctx, p);
  assert.equal(r.status, 'unchanged');
  assert.equal(t.db.rows('SELECT count(*) AS n FROM vendor_page_changes')[0].n, 0);
  assert.deepEqual(t.db.rows('SELECT status, store FROM vendor_archive'), [{ status: 'unchanged', store: 'full' }], 'the first archive record of a page read before the archive keeps its text');
});

// ── Reading it: off by default; with VENDOR_TIMELINE=1 the dossier section, the API and the MCP tool ─────────────────
test('archive (read): off by default (no route, no tool, no section); on, all three show the shown events and the chain', async () => {
  const { handle } = await import('../src/worker.js');
  const { mcp } = await import('../src/api/mcp.js');
  const rpc = (body) => new Request('https://scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }) });
  const seed = async (t) => {
    await t.db.prepare("INSERT INTO vendor_risk (domain, name, warning_signs, checks_run, summary, signals_json, checked_at, tier) VALUES ('stripe.com', 'Stripe', 0, 4, '', '[]', ?, 'healthy')").bind(t.clock.iso()).run();
    await t.db.prepare("INSERT INTO vendor_pages (domain, kind, url, found_via, added_at, checked_at, status) VALUES ('stripe.com', 'pricing', 'https://stripe.com/pricing', 'home page link', ?, ?, 'changed')").bind(t.clock.iso(), t.clock.iso()).run();
    const { archiveRecord, archiveEvents } = await import('../src/jobs/vendor-pages.js');
    const pg = { domain: 'stripe.com', kind: 'pricing', url: 'https://stripe.com/pricing' };
    await archiveRecord(t.ctx, pg, { read_at: t.clock.iso(), status: 'baseline', sha256: 'a'.repeat(64), text: 'Pro\n$29 / month', first: true });
    const rec = await archiveRecord(t.ctx, pg, { read_at: t.clock.iso(), status: 'changed', sha256: 'b'.repeat(64), text: 'Pro\n$39 / month' });
    await archiveEvents(t.ctx, pg, rec, [
      // row 6259: a price change is shown only from the price history (both dates and the second reading)
      { type: 'price_up', confidence: 'high', key: 'k1', date: '2026-12-08', detail: { v: 1, plan: 'Pro', from: 29, to: 39, currency: 'USD', cadence: 'month', text: 'Price up: Pro from $29 to $39 a month', before: { date: '2026-12-01' }, after: { date: '2026-12-08', confirmed: '2026-12-15' } } },
      { type: 'price_up', confidence: 'high', key: 'k0', date: null, detail: { plan: 'Pro', from: 29, to: 49, currency: 'USD', period: 'month' } },
      { type: 'retiring', confidence: 'low', key: 'k2', date: null, detail: { text: 'Price page mentions removing', snippet: 'We removed a FAQ entry' } },
    ], t.clock.iso());
  };
  const off = await makeTestCtx();
  await seed(off);
  assert.equal((await handle(off.ctx, new Request('https://watch.scriptsold.com/api/vendors/stripe.com/timeline'))).status, 404);
  const list = await (await mcp(off.ctx, rpc({ method: 'tools/list', params: {} }))).json();
  assert.ok(!list.result.tools.some((x) => x.name === 'vendor_timeline'));
  const call = await (await mcp(off.ctx, rpc({ method: 'tools/call', params: { name: 'vendor_timeline', arguments: { domain: 'stripe.com' } } }))).json();
  assert.equal(call.error.code, -32602);
  assert.doesNotMatch(await (await handle(off.ctx, new Request('https://scriptsold.com/doomsday/stripe.com', { headers: { 'cf-connecting-ip': '203.0.113.7' } }))).text(), /own pages said/);

  const on = await makeTestCtx({ env: { VENDOR_TIMELINE: '1' } });
  await seed(on);
  const api = await handle(on.ctx, new Request('https://watch.scriptsold.com/api/vendors/https%3A%2F%2Fwww.stripe.com%2F/timeline'));
  assert.equal(api.status, 200);
  const j = await api.json();
  assert.deepEqual([j.domain, j.records, j.texts_kept, j.chain.ok, j.chain.count], ['stripe.com', 2, 2, true, 2]);
  assert.deepEqual(j.events.map((e) => [e.type, e.text]), [['price_up', 'Price up: Pro from $29 to $39 a month (was so on 2026-12-01, changed by 2026-12-08, read again 2026-12-15)']], 'the low one is kept, never shown; a price change from one reading only is not shown');
  const list2 = await (await mcp(on.ctx, rpc({ method: 'tools/list', params: {} }))).json();
  const tool = list2.result.tools.find((x) => x.name === 'vendor_timeline');
  assert.ok(tool && !('on' in tool));
  const call2 = await (await mcp(on.ctx, rpc({ method: 'tools/call', params: { name: 'vendor_timeline', arguments: { domain: 'stripe.com' } } }))).json();
  assert.equal(call2.result.structuredContent.events.length, 1);
  const html = await (await handle(on.ctx, new Request('https://scriptsold.com/doomsday/stripe.com', { headers: { 'cf-connecting-ip': '203.0.113.7' } }))).text();
  assert.match(html, /<h2 id="timeline">What Stripe's own pages said, and when<\/h2>[\s\S]*2 readings, each stored with its SHA-256 and chained to the one before \(the chain checks out\)[\s\S]*Price up: Pro from \$29 to \$39 a month/);
});

test('archive (job): a page that flips back to a version it showed before (an A/B test) is no change', async () => {
  const t = await makeTestCtx({ env: { VENDOR_PAGES: '1', VENDOR_ARCHIVE: '0' }, registry: { apis: [] } });
  const a = page(`<h2>Starter</h2><p>$9 / month</p><h2>Pro</h2><p>$29 / month</p>${filler}`);
  const b = page(`<h2>Standard pricing</h2><p>Get started quickly with simple pricing.</p><h2>Starter</h2><p>$9 / month</p><h2>Pro</h2><p>$29 / month</p>${filler}`);
  let cur = a;
  stubWeb(t, { 'https://acme.com/robots.txt': { body: '' }, 'https://acme.com/pricing': () => ({ body: cur }) });
  const iso = t.clock.iso();
  await t.db.prepare("INSERT INTO vendor_pages (domain, kind, url, found_via, added_at) VALUES ('acme.com', 'pricing', 'https://acme.com/pricing', 'home page link', ?)").bind(iso).run();
  const read = async () => checkPage(t.ctx, t.db.rows('SELECT * FROM vendor_pages')[0]);
  const out = [];
  for (const v of [a, b, a, b]) { cur = v; out.push((await read()).status); t.clock.days(7); }
  assert.deepEqual(out, ['baseline', 'changed', 'unchanged', 'unchanged']);
  assert.equal(t.db.rows("SELECT count(*) AS n FROM vendor_archive WHERE store <> 'none'")[0].n, 2, 'each version is kept once');
});

test('archive: code in a page\'s text and a rotating banner on the terms page are not changes', () => {
  assert.equal(normalise('Pricing\nself.__next_f.push([1,"1:..."])\n<div class="x rs-3">\nPro plan'), 'Pricing\nPro plan');
  const terms = 'You agree to pay the fees for your plan in advance each month.\nWe may suspend the service for unpaid invoices after notice.';
  const a = `📢 Experience analytics the way they should be\nSign up for Clicky now and transform your analytics\n${terms}`;
  const b = `📢 Agent-ready Analytics\nJoin Clicky today and let your agent generate reports for you\n${terms}`;
  assert.deepEqual(classifyChange('terms', a, b, TODAY), []);
});

test('archive: hand-check fixes (row 6222 local run): yearless changelog dates, conditional sentences, "support ends", another currency', async () => {
  const { yearlessDates, currencyOf } = await import('../src/lib/vendor-archive.js');
  assert.deepEqual(yearlessDates('DEC.21 Improvement', TODAY), ['2026-12-21']);
  assert.deepEqual(yearlessDates('Dec 25', TODAY), ['2025-12-25'], 'a date after today is last year');
  assert.equal(changelogSilence('DEC.21 Improvement\nIssue timeline preview\nAUG.7 Release\nOld item from 2025-10-30', TODAY), null, 'the newest entry has no year');
  const base = 'Models\nThe API serves every model.';
  assert.deepEqual(classifyChange('docs', base, `${base}\nA model_not_found error alone doesn’t confirm retirement. If the API confirms that the model has retired, stop retrying that ID.`, TODAY).map((e) => e.confidence), ['low']);
  assert.deepEqual(classifyChange('changelog', base, `${base}\nSupport for Intel-based Macs ends January 15, 2027`, TODAY).map((e) => [e.confidence, e.date]), [['high', '2027-01-15']]);
  assert.equal(currencyOf('Basic\n3,650円 /mo'), 'JPY');
  assert.deepEqual(classifyChange('pricing', 'Free\n$0 / month\nBasic\n$29 / month\nGrow\n$79 / month', 'Basic\n3,650円 /mo\nGrow\n9,980円 /mo', TODAY), [], 'the page in yen is the same page read from elsewhere');
  assert.equal(normalise('Generated on 22 Dec 2026\n.css-kxjlgc{display:inline-block;flex-shrink:0;}\nPlans'), 'Plans');
});
