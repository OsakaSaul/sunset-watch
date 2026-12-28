import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyStatus, classifyCheck } from '../src/lib/classify.js';
import { readableText, containsQuote, normaliseForSearch, looksLikeChallenge } from '../src/lib/text.js';
import { recheckJob, recheckDigestJob, USER_AGENT, MAX_BODY_BYTES, MAX_REDIRECTS } from '../src/jobs/recheck.js';
import { runTick } from '../src/jobs/tick.js';
import { createFakePages } from './helpers/fake-pages.js';
import { makeTestCtx } from './helpers/ctx.js';

test('classifyStatus is the link checker function: same words for the same answers', () => {
  const u = 'https://example.com/notice';
  assert.equal(classifyStatus(200, u, u), 'ok');
  assert.equal(classifyStatus(200, u, 'https://example.com/Notice/'), 'ok');
  assert.equal(classifyStatus(200, u, 'https://example.com/'), 'redirected');
  for (const s of [401, 403, 429, 999]) assert.equal(classifyStatus(s, u, u), 'blocked');
  for (const s of [404, 410]) assert.equal(classifyStatus(s, u, u), 'dead');
  for (const s of [500, 502, 503, 400]) assert.equal(classifyStatus(s, u, u), 'unreachable');
});

test('classifyCheck: hash difference and a missing quote make "changed"; a first check is "unchanged"', () => {
  const u = 'https://example.com/n';
  const base = { status: 200, requestedUrl: u, finalUrl: u, hash: 'a', previousHash: null, quoteFound: null };
  assert.equal(classifyCheck(base), 'unchanged');
  assert.equal(classifyCheck({ ...base, previousHash: 'a' }), 'unchanged');
  assert.equal(classifyCheck({ ...base, previousHash: 'b' }), 'changed');
  assert.equal(classifyCheck({ ...base, quoteFound: false }), 'changed');
  assert.equal(classifyCheck({ ...base, quoteFound: true }), 'unchanged');
  assert.equal(classifyCheck({ ...base, finalUrl: 'https://example.com/other', previousHash: 'b' }), 'moved');
  assert.equal(classifyCheck({ ...base, status: 404 }), 'dead');
  assert.equal(classifyCheck({ ...base, status: 403 }), 'blocked');
  assert.equal(classifyCheck({ ...base, status: 503 }), 'unreachable');
});

test('readable text drops markup, scripts and comments and decodes entities', () => {
  const html = '<html><head><style>p{}</style><script>var a="x"</script></head><body><!-- hi --><h1>Shut&nbsp;down</h1><p>On&nbsp;1 Dec &amp; after, it&#39;s over.</p></body></html>';
  assert.equal(readableText(html), "Shut down On 1 Dec & after, it's over.");
});

test('quote search ignores case, curly quotes, dashes and spacing', () => {
  const text = readableText('<p>We will  shut down\nthe API on 1 December \u2013 it\u2019s final.</p>');
  assert.ok(containsQuote(text, "Shut down the API on 1 December - it's final."));
  assert.ok(!containsQuote(text, 'on 2 December'));
  assert.ok(!containsQuote(text, ''));
  assert.equal(normaliseForSearch('  A\u00a0 B '), 'a b');
});

test('a challenge page is recognised', () => {
  assert.ok(looksLikeChallenge('<html><title>Just a moment...</title>', new Headers()));
  assert.ok(looksLikeChallenge('<p>x</p>', new Headers({ 'cf-mitigated': 'challenge' })));
  assert.ok(!looksLikeChallenge('<title>API shutdown</title>', new Headers()));
});

// ---- the job ----
const urlOf = (t, id) => t.db.row('SELECT source_url FROM services WHERE id = ?', id).source_url;
async function setup(pagesFor, opts = {}) {
  const t = await makeTestCtx({ start: '2026-12-01T03:00:00.000Z', ...opts });
  const urls = t.db.rows('SELECT id, source_url, quote FROM services ORDER BY id');
  const map = {};
  for (const u of urls) map[u.source_url] = pagesFor(u);
  const pages = createFakePages(map);
  t.ctx.fetch = pages.fetch;
  return { t, pages, urls };
}
const body = (extra = '') => ({ status: 200, body: `<html><body><p>The service ends. ${extra}</p></body></html>` });
async function runAll(t) {
  const n = t.db.count('services');
  const state = { status: 'running' };
  void state;
  for (let i = 0; i <= n; i += 1) {
    const row = t.db.row("SELECT * FROM jobs WHERE name = 'recheck'") || { state_json: '{}' };
    const r = await recheckJob.run(t.ctx, row);
    await t.db.prepare("INSERT INTO jobs (name, state_json) VALUES ('recheck', ?) ON CONFLICT(name) DO UPDATE SET state_json = excluded.state_json").bind(JSON.stringify(r.state)).run();
    if (!r.more) return r.state;
  }
  throw new Error('did not finish');
}
const checks = (t) => t.db.rows('SELECT service_id, result, http_status, quote_found, note FROM source_checks ORDER BY id');

test('one source per call, with the fixed User-Agent, a GET and manual redirects', async () => {
  const { t, pages } = await setup(() => body());
  const row = { state_json: '{}' };
  const r = await recheckJob.run(t.ctx, row);
  assert.equal(r.more, true);
  assert.equal(pages.pageCount, 1);
  assert.equal(pages.pageCalls[0].init.method, 'GET');
  assert.equal(pages.pageCalls[0].init.redirect, 'manual');
  assert.equal(pages.pageCalls[0].headers['user-agent'], USER_AGENT);
  assert.match(USER_AGENT, /^ScriptsoldBot\/1\.0 \(\+https:\/\/scriptsold\.com\/bot\)$/);
  assert.ok(pages.calls[0].url.endsWith('/robots.txt'), 'robots.txt is read before the page');
  assert.equal(pages.calls[0].headers['user-agent'], USER_AGENT);
  assert.equal(t.db.count('source_checks'), 1);
});

test('every class from fake pages, and the run never touches status, date, events or the outbox', async () => {
  const ids = ['alexa-awis', 'proxycurl', 'clearbit-enrichment'];
  const { t, pages } = await setup((u) => {
    switch (u.id) {
      case 'alexa-awis': return { status: 404 };
      case 'proxycurl': return { status: 403 };
      case 'clearbit-enrichment': return { status: 301, location: 'https://example.org/moved' };
      default: return body();
    }
  });
  pages.set('https://example.org/moved', { status: 200, body: '<p>somewhere else</p>' });
  const before = {
    services: JSON.stringify(t.db.rows('SELECT id, status, date, summary, quote, updated_at FROM services ORDER BY id')),
    events: t.db.count('service_events'),
    outbox: t.db.count('outbox'),
  };
  await runAll(t);
  const got = Object.fromEntries(checks(t).map((c) => [c.service_id, c]));
  assert.equal(got['alexa-awis'].result, 'dead');
  assert.equal(got.proxycurl.result, 'blocked');
  assert.equal(got['clearbit-enrichment'].result, 'moved');
  assert.equal(t.db.count('source_checks'), t.db.count('services'));
  assert.equal(JSON.stringify(t.db.rows('SELECT id, status, date, summary, quote, updated_at FROM services ORDER BY id')), before.services);
  assert.equal(t.db.count('service_events'), before.events);
  assert.equal(t.db.count('outbox'), before.outbox);
  for (const id of ids) assert.ok(got[id]);
});

test('unreachable (network, timeout, 500), challenge page and too many redirects', async () => {
  const { t } = await setup(() => body());
  const hop = (n) => ({ status: 302, location: `https://hop${n}.example.net/` });
  t.ctx.fetch = createFakePages({
    [urlOf(t, 'alexa-awis')]: 'network', [urlOf(t, 'proxycurl')]: 'timeout', [urlOf(t, 'clearbit-enrichment')]: { status: 500 },
    [urlOf(t, 'lusha-person-v2')]: { status: 200, body: '<title>Just a moment...</title>' },
    [urlOf(t, 'x-v11-search')]: hop(1), 'https://hop1.example.net/': hop(2), 'https://hop2.example.net/': hop(3), 'https://hop3.example.net/': hop(4), 'https://hop4.example.net/': body(),
  }).fetch;
  await runAll(t);
  const got = Object.fromEntries(checks(t).map((c) => [c.service_id, c]));
  assert.equal(got['alexa-awis'].result, 'unreachable');
  assert.equal(got.proxycurl.result, 'unreachable');
  assert.equal(got['clearbit-enrichment'].result, 'unreachable');
  assert.equal(got['lusha-person-v2'].result, 'blocked');
  assert.equal(got['x-v11-search'].result, 'unreachable');
  assert.match(got['x-v11-search'].note, /too many redirects/);
});

test('redirects are followed by hand up to 3 hops and counted as requests', async () => {
  const { t } = await setup(() => body());
  const first = t.db.row('SELECT id, source_url FROM services ORDER BY id LIMIT 1');
  const pages = createFakePages({
    [first.source_url]: { status: 301, location: '/a' },
    [new URL('/a', first.source_url).href]: { status: 302, location: 'https://b.example.net/x' },
    'https://b.example.net/x': { status: 307, location: 'https://c.example.net/y' },
    'https://c.example.net/y': body(),
  });
  t.ctx.fetch = pages.fetch;
  await recheckJob.run(t.ctx, { state_json: '{}' });
  assert.equal(pages.pageCount, MAX_REDIRECTS + 1);
  assert.equal(pages.calls.length - pages.pageCount, 3, 'robots.txt once per site: the first site, b and c');
  assert.equal(checks(t)[0].service_id, first.id);
  assert.equal(checks(t)[0].result, 'moved');
});

test('a redirect to plain http is refused', async () => {
  const { t } = await setup(() => body());
  const first = t.db.row('SELECT id, source_url FROM services ORDER BY id LIMIT 1');
  const pages = createFakePages({ [first.source_url]: { status: 301, location: 'http://insecure.example.net/' } });
  t.ctx.fetch = pages.fetch;
  await recheckJob.run(t.ctx, { state_json: '{}' });
  assert.equal(pages.pageCount, 1);
  assert.equal(checks(t)[0].result, 'unreachable');
  assert.match(checks(t)[0].note, /not https/);
});

test('429 and Retry-After are skipped without a retry', async () => {
  const { t } = await setup(() => body());
  const ids = t.db.rows('SELECT id, source_url FROM services ORDER BY id LIMIT 2');
  const pages = createFakePages({
    [ids[0].source_url]: { status: 429, body: 'slow down' },
    [ids[1].source_url]: { status: 503, headers: { 'retry-after': '120' } },
  });
  t.ctx.fetch = pages.fetch;
  let row = { state_json: '{}' };
  let r = await recheckJob.run(t.ctx, row);
  row = { state_json: JSON.stringify(r.state) };
  await recheckJob.run(t.ctx, row);
  assert.equal(pages.pageCount, 2, 'one request each');
  assert.deepEqual(checks(t).map((c) => c.result), ['skipped', 'skipped']);
});

test('the body is read only up to 200 KB', async () => {
  const { t } = await setup(() => body());
  const first = t.db.row('SELECT source_url FROM services ORDER BY id LIMIT 1');
  let pulled = 0;
  const big = 'x'.repeat(1024);
  t.ctx.fetch = async () => new Response(new ReadableStream({
    pull(c) { pulled += 1; c.enqueue(new TextEncoder().encode(big)); if (pulled > 5000) c.close(); },
  }), { status: 200, headers: { 'content-type': 'text/html' } });
  await recheckJob.run(t.ctx, { state_json: '{}' });
  // The same endless answer serves robots.txt first, which stops at its own 64 KB cap (row 5970).
  assert.ok(pulled * 1024 <= MAX_BODY_BYTES + 64 * 1024 + 64 * 1024 + 2 * 1024, `pulled ${pulled} KB`);
  assert.equal(checks(t)[0].result, 'unchanged');
  void first;
});

test('the quote check: found, then the notice changes and the quote is missing', async () => {
  const { t } = await setup(() => body());
  const svc = t.db.row("SELECT id, source_url FROM services ORDER BY id LIMIT 1");
  await t.db.prepare('UPDATE services SET quote = ? WHERE id = ?').bind('The service ends.', svc.id).run();
  const pages = createFakePages({ [svc.source_url]: body() });
  t.ctx.fetch = pages.fetch;
  await recheckJob.run(t.ctx, { state_json: '{}' });
  assert.equal(checks(t)[0].quote_found, 1);
  assert.equal(checks(t)[0].result, 'unchanged');
  t.clock.minutes(1);
  pages.set(svc.source_url, { status: 200, body: '<p>A different notice.</p>' });
  await recheckJob.run(t.ctx, { state_json: '{}' });
  const last = checks(t)[1];
  assert.equal(last.quote_found, 0);
  assert.equal(last.result, 'changed');
  assert.match(last.note, /was: unchanged/);
});

test('changed text is "changed" on the next run, equal text "unchanged", and entries without a quote have quote_found null', async () => {
  const { t } = await setup(() => body());
  const svc = t.db.row("SELECT id, source_url FROM services ORDER BY id LIMIT 1");
  const pages = createFakePages({ [svc.source_url]: body('v1') });
  t.ctx.fetch = pages.fetch;
  await recheckJob.run(t.ctx, { state_json: '{}' });
  t.clock.minutes(1);
  await recheckJob.run(t.ctx, { state_json: '{}' });
  pages.set(svc.source_url, body('v2'));
  t.clock.minutes(1);
  await recheckJob.run(t.ctx, { state_json: '{}' });
  assert.deepEqual(checks(t).map((c) => c.result), ['unchanged', 'unchanged', 'changed']);
  assert.equal(checks(t)[0].quote_found, null);
});

test('through ticks: starts on day 1 at 03:00, one source per tick, resumes after a failed tick, ends with its notes, and no mail', async () => {
  const t = await makeTestCtx({ start: '2026-11-20T00:00:00.000Z' });
  const n = t.db.count('services');
  const pages = createFakePages({});
  t.ctx.fetch = pages.fetch; // every source answers 404: dead
  for (let i = 0; i < 6; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  t.clock.set('2026-12-01T03:00:30.000Z');
  assert.equal(t.db.count('source_checks'), 0);
  // let the daily jobs of the first days settle: run ticks until some check is written
  let guard = 0;
  while (t.db.count('source_checks') === 0 && guard++ < 50) { await runTick(t.ctx); t.clock.minutes(5); }
  assert.ok(t.db.count('source_checks') >= 1);
  const before = t.db.count('source_checks');
  await runTick(t.ctx);
  t.clock.minutes(5);
  assert.ok(t.db.count('source_checks') <= before + 1, 'at most one per tick');
  // a failing tick in the middle: the next one carries on from the same place
  const original = t.ctx.db.batch;
  const cursorBefore = JSON.parse(t.db.row("SELECT state_json FROM jobs WHERE name = 'recheck'").state_json).cursor;
  const orig = t.ctx.db.prepare.bind(t.ctx.db);
  let boom = true;
  t.ctx.db.prepare = (sql) => { if (boom && sql.startsWith('INSERT INTO source_checks')) { boom = false; throw new TypeError('x'); } return orig(sql); };
  await runTick(t.ctx);
  t.ctx.db.prepare = orig;
  void original;
  t.clock.minutes(20);
  for (let i = 0; i < n + 30; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  const rs = JSON.parse(t.db.row("SELECT state_json FROM jobs WHERE name = 'recheck'").state_json);
  assert.equal(rs.status, 'done');
  assert.ok(rs.cursor >= cursorBefore);
  assert.equal(t.db.count('source_checks'), n);
  // Row 7189: the results are kept as notes, not mailed
  const notes = t.db.rows("SELECT line, times FROM look_notes WHERE source = 'source re-check'");
  assert.ok(notes.length >= 1 && notes.some((x) => /dead/.test(x.line)));
  assert.equal(t.db.count('service_events', "kind = 'update'"), 0);
  // finished and mailed: ticking on sends no second digest
  for (let i = 0; i < 10; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  assert.deepEqual(t.db.rows("SELECT line, times FROM look_notes WHERE source = 'source re-check'"), notes);
  assert.equal(t.db.rows("SELECT id FROM outbox WHERE payload_json LIKE '%re-check results%'").length, 0);
});

test('the notes list only what is not unchanged; an all-unchanged run leaves none, and nothing is mailed', async () => {
  // Row 7189: a page shows the quote its entry records (one of the 22 has one now)
  const page = (x) => body(`Notice. ${x.quote || ''} Thank you.`);
  const { t } = await setup(page);
  await runAll(t);
  const r = await recheckDigestJob.run(t.ctx);
  assert.equal(r.noted, 0);
  assert.equal(t.db.count('look_notes'), 0);
  assert.equal(t.db.count('outbox'), 0);
  assert.equal(r.state.run_id.length > 0, true);
  // a second run in which one source disappears
  const first = t.db.row('SELECT id, source_url FROM services ORDER BY id LIMIT 1');
  t.clock.days(31);
  t.ctx.fetch = createFakePages(Object.fromEntries(t.db.rows('SELECT source_url, quote FROM services').map((x) => [x.source_url, x.source_url === first.source_url ? { status: 410 } : page(x)]))).fetch;
  await t.db.prepare("UPDATE jobs SET state_json = ? WHERE name = 'recheck'").bind(JSON.stringify({ status: 'done', run_id: 'old' })).run();
  await runAll(t);
  const d = await recheckDigestJob.run(t.ctx, {});
  assert.equal(d.noted, 1);
  assert.equal(t.db.count('outbox', "kind = 'maintainer'"), 0);
  const kept = t.db.rows('SELECT line FROM look_notes');
  assert.equal(kept.length, 1);
  assert.match(kept[0].line, new RegExp(first.id));
  assert.match(kept[0].line, /dead, HTTP 410, was: unchanged.*Source page \(https:/);
});

// ---- stored override: the scripted page is not the baseline (owner decision, 2026-12-01) ----
test('an entry with a stored override is not reported "changed" when its scripted page lacks the quote or changes; real problems are still reported', async () => {
  const { baselineOf } = await import('./helpers/baseline.js');
  const { REGISTRY } = await import('../src/generated/registry.js');
  const reg = structuredClone(baselineOf(REGISTRY));
  const over = reg.apis.find((a) => a.id === 'proxycurl');
  over.source.override_reason = 'The page text is built by script, so this tool plain fetch cannot see it.';
  over.quote = 'The service ends on the date in the notice.';
  const plain = reg.apis.find((a) => a.id === 'bing-search');
  plain.quote = 'The service ends on the date in the notice.';
  const t = await makeTestCtx({ start: '2026-12-01T03:00:00.000Z', registry: reg });
  const urlOf = (id) => reg.apis.find((a) => a.id === id).source.url;
  const pages = createFakePages({ [urlOf('proxycurl')]: body('v1 shell'), [urlOf('bing-search')]: body('v1 shell') });
  t.ctx.fetch = pages.fetch;
  const run = async (id) => { await t.db.prepare("UPDATE jobs SET state_json = '{}' WHERE name = 'recheck'").run().catch(() => {}); const state = { status: 'running', run_id: `r-${t.clock.now()}`, cursor: 0 }; const rows = t.db.rows('SELECT id FROM services ORDER BY id'); state.cursor = rows.findIndex((r) => r.id === id); await recheckJob.run(t.ctx, { state_json: JSON.stringify(state) }); t.clock.minutes(1); };
  await run('proxycurl');
  await run('bing-search');
  pages.set(urlOf('proxycurl'), body('v2 a completely different shell'));
  t.clock.days(31);
  await run('proxycurl');
  const rows = t.db.rows("SELECT service_id, result, quote_found, text_hash, note FROM source_checks ORDER BY id");
  const mine = rows.filter((r) => r.service_id === 'proxycurl');
  assert.deepEqual(mine.map((r) => r.result), ['unchanged', 'unchanged'], 'neither the missing quote nor a changed shell is a change');
  assert.ok(mine.every((r) => r.quote_found === null && r.text_hash === null));
  assert.match(mine[0].note, /stored override.*not compared/);
  const control = rows.find((r) => r.service_id === 'bing-search');
  assert.equal(control.result, 'changed', 'without an override the missing quote is still reported');
  assert.equal(control.quote_found, 0);
  // a dead page is still reported for the overridden entry
  pages.set(urlOf('proxycurl'), { status: 404, body: 'gone' });
  t.clock.days(31);
  await run('proxycurl');
  assert.equal(t.db.rows("SELECT result FROM source_checks WHERE service_id = 'proxycurl' ORDER BY id").at(-1).result, 'dead');
});

test('robots.txt: a Disallow for ScriptsoldBot skips the page and says why; nothing else is read', async () => {
  const { t } = await setup(() => body());
  const first = t.db.row('SELECT id, source_url FROM services ORDER BY id LIMIT 1');
  const origin = new URL(first.source_url).origin;
  const path = new URL(first.source_url).pathname;
  const pages = createFakePages({ [`${origin}/robots.txt`]: { status: 200, body: `User-agent: *\nAllow: /\n\nUser-agent: ScriptsoldBot\nDisallow: ${path}\n`, headers: { 'content-type': 'text/plain' } }, [first.source_url]: body() });
  t.ctx.fetch = pages.fetch;
  await recheckJob.run(t.ctx, { state_json: '{}' });
  assert.equal(pages.pageCount, 0, 'the page itself is not requested');
  assert.equal(checks(t)[0].result, 'skipped');
  assert.match(checks(t)[0].note, /robots\.txt asks ScriptsoldBot not to read this page/);
});

test('robots.txt: a rule for other bots only, a 404 robots.txt, and a 503 robots.txt', async () => {
  const { t } = await setup(() => body());
  const ids = t.db.rows('SELECT id, source_url FROM services ORDER BY id LIMIT 3');
  const o = (i) => new URL(ids[i].source_url).origin;
  const pages = createFakePages({
    [`${o(0)}/robots.txt`]: { status: 200, body: 'User-agent: Googlebot\nDisallow: /\n' },
    [ids[0].source_url]: body(), [ids[1].source_url]: body(), [ids[2].source_url]: body(),
  });
  if (o(2) !== o(0) && o(2) !== o(1)) pages.set(`${o(2)}/robots.txt`, { status: 503 });
  t.ctx.fetch = pages.fetch;
  let row = { state_json: '{}' };
  for (let i = 0; i < 3; i += 1) { const r = await recheckJob.run(t.ctx, row); row = { state_json: JSON.stringify(r.state) }; }
  const got = checks(t);
  assert.notEqual(got[0].result, 'skipped', 'a Googlebot rule does not apply to us');
  assert.notEqual(got[1].result, 'skipped', 'no robots.txt (404) allows');
  if (o(2) !== o(0) && o(2) !== o(1)) { assert.equal(got[2].result, 'skipped'); assert.match(got[2].note, /robots\.txt answered 503/); }
});
