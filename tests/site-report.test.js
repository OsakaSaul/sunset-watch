// Row 6556: the one website report. Four sections, a to-do list ranked by harm then by cost, built only from what the
// scan, the AI-search check and its extra checks found, and the AI-search endpoint now answering those extra checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, harmWord, rank, SECTIONS } from '../public/scan/report-model.js';
import { siteScan, siteGeo, reportExtra } from '../src/api/site-scan.js';
import { makeTestCtx } from './helpers/ctx.js';

const SCAN = {
  domain: 'shoptest.com',
  url: 'https://shoptest.com/',
  findings: [
    { id: 'jquery', name: 'jQuery', version: '1.12.4', status: 'vulnerable', fixVersion: '3.5.0', vulns: { count: 4, ids: ['CVE-2020-11022'], kev: [] }, evidence: ['/js/jquery-1.12.4.min.js'], sources: [['https://osv.dev/', 'OSV.dev']] },
    { id: 'php', name: 'PHP', version: '7.4', status: 'ended', eolDate: '2022-11-28', evidence: 'x-powered-by: PHP/7.4', sources: [['https://endoflife.date/php', 'endoflife.date']] },
    { id: 'bootstrap', name: 'Bootstrap', version: '4.6.2', status: 'behind', fixVersion: '5.3.3', evidence: ['/css/bootstrap.css'], sources: [] },
    { id: 'react', name: 'React', version: '18.3.1', status: 'current', evidence: ['x'], sources: [] },
    { id: 'node', name: 'Node.js', version: '20', status: 'scheduled', eolDate: '2026-04-30', evidence: ['x'], sources: [] },
  ],
  plugins: [{ slug: 'old-slider', version: '1.0', status: 'deprecated', note: 'Abandoned: no update since 2019.', evidence: '/wp-content/plugins/old-slider/a.js', sources: [] }],
  tools: [],
};
const GEO = { count: 5, top: [
  { effect_word: 'High', title: 'robots.txt blocks OAI-SearchBot', page: 'https://shoptest.com/robots.txt', why_url: 'https://example.org/bots' },
  { effect_word: 'Medium', title: '2 pages have no H1', page: 'https://shoptest.com/a', why_url: 'https://example.org/h' },
  { effect_word: 'Low', title: '3 articles carry no date', page: '', why_url: '' },
] };
const EXTRA = {
  read: true,
  items: [
    { key: 'api:tag-universal-analytics', name: 'Universal Analytics tag', status: 'ended', date: '2023-07-01', note: 'Google stopped collecting data.', url: 'https://developers.google.com/analytics', fix: 'remove it' },
    { key: 'cert:shoptest.com', name: 'Certificate for shoptest.com', status: 'scheduled', date: '2027-01-05', note: 'ends in 13 days', url: 'https://crt.sh/', fix: 'renew the certificate' },
    { key: 'cert:ok', name: 'Certificate', status: 'ok', note: 'Valid' },
  ],
  tools: [
    { id: 'intercom', name: 'Intercom', cat: 'chat', dom: 'intercom.com', flags: [], alternatives: [{ name: 'GetFoxChat', url: 'https://getfoxchat.com/pricing' }] },
    { id: 'oldtool', name: 'OldTool', cat: 'forms', dom: 'oldtool.com', flags: [{ text: 'OldTool API ends 2027-02-01.', url: 'https://oldtool.com/notice' }], alternatives: [{ name: 'Tally', url: 'https://tally.so/pricing' }] },
  ],
};

test('four sections in the plan order, each item placed by what it is', () => {
  const r = buildReport(SCAN, GEO, EXTRA);
  assert.deepEqual(r.sections.map((s) => s.title), ['Broken now', 'About to end', 'Could be better or cheaper', 'Not ready for AI search']);
  const titles = (id) => r.sections.find((s) => s.id === id).items.map((i) => i.title);
  assert.ok(titles('broken').some((t) => /PHP 7\.4 is past its end of life/.test(t)));
  assert.ok(titles('broken').some((t) => /jQuery 1\.12\.4 has 4 known vulnerabilities/.test(t)));
  assert.ok(titles('broken').some((t) => /Universal Analytics tag stopped working on 2023-07-01/.test(t)));
  assert.ok(titles('dying').some((t) => /Node\.js 20 reaches its end of life on 2026-04-30/.test(t)));
  assert.ok(titles('dying').some((t) => /old-slider/.test(t)));
  assert.ok(titles('dying').some((t) => /Certificate for shoptest\.com ends on 2027-01-05/.test(t)));
  assert.ok(titles('dying').some((t) => /OldTool: OldTool API ends 2027-02-01/.test(t)));
  assert.ok(titles('better').some((t) => /Bootstrap 4\.6\.2 is behind/.test(t)));
  assert.ok(titles('better').some((t) => /Intercom \(chat\): other options/.test(t)));
  assert.equal(titles('ai').length, 3);
  assert.equal(r.sections.find((s) => s.id === 'ai').more, 2);
  assert.ok(!JSON.stringify(r).includes('React'), 'a current version is not an item');
  assert.ok(!titles('dying').some((t) => /^Certificate ends/.test(t)), 'a valid certificate is not an item');
});

test('a version past its end is told to move to a supported one, not only to the advisory patch', () => {
  const r = buildReport({ findings: [{ name: 'Bootstrap', version: '3.3.7', status: 'ended', eolDate: '2019-07-24', fixVersion: '3.4.1', vulns: { count: 6, ids: [] }, evidence: ['x'] }] });
  assert.equal(r.todo[0].fix, 'Move to a supported version. 3.4.1 is the lowest that clears the published advisories; check its own end date.');
  const v = buildReport({ findings: [{ name: 'jQuery', version: '3.4.0', status: 'vulnerable', fixVersion: '3.5.0', vulns: { count: 2, ids: [] }, evidence: ['x'] }] });
  assert.equal(v.todo[0].fix, 'Update to 3.5.0 or later.');
});

test('the to-do list: most harm first, the cheapest fix first among equals, comparisons left out', () => {
  const r = buildReport(SCAN, GEO, EXTRA);
  const harms = r.todo.map((i) => i.harm);
  assert.deepEqual(harms, [...harms].sort((a, b) => b - a));
  const broken = r.todo.filter((i) => i.harm === 3);
  assert.deepEqual(broken.map((i) => i.cost), [...broken.map((i) => i.cost)].sort());
  assert.equal(broken[0].cost, 1, 'a tag to remove or a patch release comes before a platform move');
  assert.ok(!r.todo.some((i) => /other options/.test(i.title)));
  assert.equal(r.counts.todo, r.todo.length);
});

test('every item says what we saw, why it matters and the fix; never a bare score', () => {
  const r = buildReport(SCAN, GEO, EXTRA);
  for (const s of r.sections) for (const i of s.items) {
    assert.ok(i.title && i.fix, `title and fix: ${i.title}`);
    assert.ok(i.why || i.why_url, `why: ${i.title}`);
    assert.ok(i.seen || i.section === 'ai', `seen: ${i.title}`);
  }
  assert.ok(!/score/i.test(JSON.stringify(r.sections.map((s) => s.items))));
});

test('before the AI-search check answers, the report shows what the scan found and says the rest is pending', () => {
  const r = buildReport(SCAN, null, null);
  assert.equal(r.pending.geo, true);
  assert.equal(r.pending.extra, true);
  assert.equal(r.sections.find((s) => s.id === 'ai').items.length, 0);
  assert.ok(r.sections[0].items.length >= 2);
  assert.equal(SECTIONS.length, 4);
  assert.deepEqual(buildReport({}, null, null).todo, []);
});

test('row 6685: "Soon" is said only of things that end; a missing header could be better', () => {
  const hdr = { kind: 'security', key: 'sec:headers:hsts', name: 'Security headers', section: 'better', harm: 2, cost: 1, title: '2 security headers are missing', seen: 'x', note: 'y', url: '', fix: 'z' };
  const r = buildReport(SCAN, GEO, { ...EXTRA, items: [...EXTRA.items, hdr, { key: 'domain:shoptest.com', name: 'Domain registration for shoptest.com', status: 'scheduled', date: '2027-01-24', note: 'ends', url: '', fix: 'renew the domain' }] });
  const word = (re) => harmWord(r.todo.find((i) => re.test(i.title)));
  assert.equal(word(/security headers are missing/), 'Could be better');
  assert.equal(word(/^Certificate for/), 'Soon');
  assert.equal(word(/^Domain registration/), 'Soon');
  assert.equal(word(/^PHP 7\.4/), 'Broken');
  for (const i of r.todo) assert.equal(harmWord(i) === 'Soon', i.section === 'dying', i.title);
  assert.equal(harmWord({ section: 'broken', harm: 2 }), 'Broken', 'a dead link is broken now');
});

test('rank keeps equal items stable by section then title', () => {
  const a = rank([{ harm: 1, cost: 1, section: 'ai', title: 'b' }, { harm: 1, cost: 1, section: 'broken', title: 'z' }, { harm: 1, cost: 1, section: 'ai', title: 'a' }]);
  assert.deepEqual(a.map((i) => i.title), ['z', 'a', 'b']);
});

const PAGE = '<html><head><title>Shop</title><script>gtag("config", "UA-12345-1");</script></head><body><h1>Shop</h1><p>We sell things to people who need them every day.</p></body></html>';
function fakeWeb() {
  const calls = [];
  const fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.startsWith('https://shoptest.com/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
    if (u === 'https://shoptest.com/' || u === 'https://shoptest.com') return new Response(PAGE, { status: 200, headers: { 'content-type': 'text/html' } });
    if (u.startsWith('https://crt.sh/')) return new Response('[]', { status: 200 });
    return new Response('not found', { status: 404 });
  };
  return { fetch, calls };
}

test('reportExtra reads the page once more for the extra checks and flags the tools', async () => {
  const web = fakeWeb();
  const ctx = { fetch: web.fetch, now: () => Date.parse('2026-12-23T00:00:00Z'), registry: { apis: [] }, db: null };
  const x = await reportExtra(ctx, { domain: 'shoptest.com', url: 'https://shoptest.com/', tools: [{ id: 'x', name: 'Crisp', cat: 'chat', dom: 'crisp.chat' }] });
  assert.equal(x.read, true);
  assert.ok(x.items.some((i) => i.key === 'api:tag-universal-analytics'));
  assert.equal(x.tools[0].alternatives[0].name, 'GetFoxChat');
  assert.ok(web.calls.length <= 8, `outside reads: ${web.calls.length}`);
  const down = await reportExtra({ ...ctx, fetch: async () => { throw new Error('down'); } }, { domain: 'shoptest.com', url: 'https://shoptest.com/' });
  assert.equal(down.read, false);
  assert.deepEqual(down.items, []);
});

test('the AI-search endpoint answers the extra checks, keeps them, and adds them to a result kept before', async () => {
  const t = await makeTestCtx();
  const web = fakeWeb();
  t.ctx.fetch = web.fetch;
  const post = (url) => new Request('https://scriptsold.com/scan/api/x', { method: 'POST', headers: { origin: 'https://scriptsold.com', 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' }, body: JSON.stringify({ url }) });
  assert.equal((await siteScan(t.ctx, post('shoptest.com'))).status, 200);
  const j = await (await siteGeo(t.ctx, post('shoptest.com'))).json();
  assert.equal(j.extra.read, true);
  assert.ok(j.extra.items.some((i) => i.key === 'api:tag-universal-analytics'));
  const n = web.calls.length;
  const again = await (await siteGeo(t.ctx, post('shoptest.com'))).json();
  assert.equal(again.cached, true);
  assert.deepEqual(again.extra, j.extra);
  assert.equal(web.calls.length, n, 'kept: nothing read again');
  // a result kept before row 6556 has no extra checks: they are read once and kept
  const row = await t.ctx.db.prepare('SELECT result_json FROM geo_checks WHERE domain = ?').bind('shoptest.com').first();
  const old = JSON.parse(row.result_json);
  delete old.report_extra;
  await t.ctx.db.prepare('UPDATE geo_checks SET result_json = ? WHERE domain = ?').bind(JSON.stringify(old), 'shoptest.com').run();
  const filled = await (await siteGeo(t.ctx, post('shoptest.com'))).json();
  assert.equal(filled.cached, true);
  assert.equal(filled.extra.read, true);
  const m = web.calls.length;
  await siteGeo(t.ctx, post('shoptest.com'));
  assert.equal(web.calls.length, m);
});
