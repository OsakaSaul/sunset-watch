// Row 6258: the agency view. The extra outside checks of a site, the client screen (sorted, shared problems), the
// client PDF, the pasted list, and the number of outside requests one weekly check of a site costs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../src/worker.js';
import { deadTags, storeLinks, storeLinkState, themeVersions, judgeTheme, siteExtras } from '../src/lib/site-extra.js';
import { clientsView, parseSiteList, problemKey, sitePdf, sampleSite, siteHours, LIMITS_TEXT } from '../src/lib/agency.js';
import { recheckAndRecord } from '../src/jobs/projects.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://scriptsold.com';
const NOW = Date.parse('2026-12-22T00:00:00Z');
const pdfText = (bytes) => Buffer.from(bytes).toString('latin1');

test('dead tags: Universal Analytics, Google Optimize and AddThis, each with its notice; a GA4 tag is not one', () => {
  assert.deepEqual(deadTags('<script>gtag("config", "UA-12345-1");</script>').map((t) => t.id), ['tag-universal-analytics']);
  assert.deepEqual(deadTags("<script>ga('create', 'UA-99999-2', 'auto');</script>").map((t) => t.id), ['tag-universal-analytics']);
  assert.deepEqual(deadTags('<script src="https://www.googleoptimize.com/optimize.js?id=OPT-ABC123"></script>').map((t) => t.id), ['tag-google-optimize']);
  assert.deepEqual(deadTags('<script src="//s7.addthis.com/js/300/addthis_widget.js#pubid=x"></script>').map((t) => t.id), ['tag-addthis']);
  assert.deepEqual(deadTags('<script>gtag("config", "G-ABCDE12345");</script><p>UA-12345-1 in some text</p>'), []);
  for (const t of deadTags('gtag("config", "UA-1234-1") googleoptimize.com/optimize.js addthis_widget.js')) {
    assert.match(t.url, /^https?:\/\//);
    assert.match(t.date, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('store links: App Store, Google Play and Chrome Web Store, once each; a gone app is told by the store itself', async () => {
  const html = `<a href="https://apps.apple.com/us/app/gmail/id422689480?x=1">a</a><a class=x href='https://play.google.com/store/apps/details?id=com.a.b&amp;hl=en'>b</a>
<a href="https://play.google.com/store/apps/details?id=com.a.b">again</a><a href="https://chromewebstore.google.com/detail/name/abcdefghijklmnopabcdefghijklmnop">c</a><a href="/about">x</a>`;
  const links = storeLinks(html, 'https://x.example/');
  assert.deepEqual(links.map((l) => l.store), ['App Store', 'Google Play', 'Chrome Web Store']);
  assert.equal(links[1].url, 'https://play.google.com/store/apps/details?id=com.a.b');
  const ctx = (status, location) => ({ fetch: async () => new Response('', { status, headers: location ? { location } : {} }) });
  assert.equal(await storeLinkState(ctx(404), links[0]), 'gone');
  assert.equal(await storeLinkState(ctx(200), links[0]), 'ok');
  assert.equal(await storeLinkState(ctx(301, 'https://chromewebstore.google.com/detail/empty-title/abcdefghijklmnopabcdefghijklmnop'), links[2]), 'gone');
  assert.equal(await storeLinkState(ctx(301, 'https://chromewebstore.google.com/detail/real-name/abcdefghijklmnopabcdefghijklmnop'), links[2]), 'ok');
  assert.equal(await storeLinkState(ctx(429), links[0]), 'unknown');
  assert.equal(await storeLinkState({ fetch: async () => { throw new Error('down'); } }, links[0]), 'unknown');
});

test('themes: the version from the stylesheet address, judged against WordPress.org; premium themes are not judged', async () => {
  const t = themeVersions('<link href="https://x.example/wp-content/themes/astra/style.css?ver=4.1.2"><script src="https://x.example/wp-content/themes/astra/js/a.js"></script>');
  assert.deepEqual(t.map((x) => `${x.slug}@${x.version}`), ['astra@4.1.2']);
  const api = (body) => ({ now: () => NOW, fetch: async () => new Response(JSON.stringify(body)) });
  assert.equal((await judgeTheme(api({ version: '4.8.0', last_updated: '2026-11-01' }), t[0], NOW)).status, 'behind');
  assert.equal((await judgeTheme(api({ version: '4.1.2', last_updated: '2026-11-01' }), t[0], NOW)).status, 'ok');
  assert.equal((await judgeTheme(api({ version: '4.1.2', last_updated: '2023-01-01' }), t[0], NOW)).status, 'deprecated');
  assert.equal((await judgeTheme(api({ error: 'Theme not found' }), t[0], NOW)).status, 'unknown');
});

// A fake web for one WordPress client site; every outside request is counted.
function fakeWeb() {
  const calls = [];
  const pages = {
    'https://client.example.com/robots.txt': 'User-agent: *\nDisallow: /wp-admin/\n',
    'https://client.example.com/': `<html><head><meta name="generator" content="WordPress 6.1.1">
<link rel="stylesheet" href="https://client.example.com/wp-content/themes/oldtheme/style.css?ver=1.0.0">
<link rel="stylesheet" href="https://client.example.com/wp-content/plugins/old-slider/css/s.css?ver=2.1.0">
<script src="https://client.example.com/wp-includes/js/jquery/jquery.min.js?ver=3.6.0"></script>
<script>gtag('config', 'UA-11111-1');</script></head><body>
<a href="https://apps.apple.com/us/app/client/id1111111111">Our app</a></body></html>`,
    'https://client.example.com/wp-content/themes/oldtheme/style.css?ver=1.0.0': '/* theme */',
    'https://client.example.com/wp-content/plugins/old-slider/css/s.css?ver=2.1.0': '/* s */',
    'https://client.example.com/wp-includes/js/jquery/jquery.min.js?ver=3.6.0': '/*! jQuery v3.6.0 */',
  };
  const fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push(u);
    if (u.startsWith('https://api.wordpress.org/plugins/info/')) return new Response(JSON.stringify({ slug: 'old-slider', version: '2.1.0', last_updated: '2022-03-14 10:00am GMT' }));
    if (u.startsWith('https://api.wordpress.org/themes/info/')) return new Response(JSON.stringify({ slug: 'oldtheme', version: '1.0.0', last_updated: '2021-05-01' }));
    if (u.startsWith('https://apps.apple.com/')) return new Response('', { status: 404 });
    if (u.startsWith('https://api.certspotter.com/')) return new Response(JSON.stringify([{ dns_names: ['client.example.com', 'www.client.example.com'], not_after: '2027-01-05T00:00:00Z' }]));
    if (u === 'https://api.osv.dev/v1/query') return new Response('{}');
    if (u.startsWith('https://endoflife.date/')) return new Response('[]', { status: 404 });
    if (u.startsWith('https://registry.npmjs.org/')) return new Response(JSON.stringify({ version: '3.7.1' }));
    if (u in pages) return new Response(pages[u], { headers: { 'content-type': u.endsWith('/') ? 'text/html' : 'text/plain', 'x-powered-by': 'PHP/7.4.33' } });
    return new Response('no', { status: 404 });
  };
  return { fetch, calls };
}

test('siteExtras: a dead tag, a gone app, an abandoned theme and a certificate ending soon, in 4 outside requests', async () => {
  const web = fakeWeb();
  const ctx = { now: () => NOW, fetch: web.fetch };
  const html = await (await web.fetch('https://client.example.com/')).text();
  web.calls.length = 0;
  const x = await siteExtras(ctx, { html, base: 'https://client.example.com/', assets: [], domain: 'client.example.com', isWordPress: true });
  assert.deepEqual(x.items.map((i) => `${i.key}=${i.status}`).sort(), ['api:store:https://apps.apple.com/us/app/client/id1111111111=ended', 'api:tag-universal-analytics=ended', 'cert:client.example.com=scheduled', 'theme:oldtheme@1.0.0=deprecated']);
  assert.equal(web.calls.length, 4, 'one store page, one theme lookup, one certificate lookup, one domain registry lookup (row 6589; not answered here, so no item)');
});

async function signUp(t, email) {
  const r = (path, body, cookie) => new Request(`${SITE}${path}`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  assert.equal((await handle(t.ctx, r('/projects/api/signin', { email }))).status, 202);
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, 'https://scriptsold.com/projects/#confirm=');
  const c = await handle(t.ctx, r('/projects/api/confirm', { token }));
  assert.equal(c.status, 200);
  return c.headers.get('set-cookie').split(';')[0];
}
const call = (path, { method = 'GET', body, cookie, origin = SITE } = {}) => new Request(`${SITE}${path}`, { method, headers: { ...(origin ? { origin } : {}), 'cf-connecting-ip': '203.0.113.9', ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });

test('the pasted list: addresses one per line or by commas, repeats and non-addresses set aside', () => {
  const r = parseSiteList('clientone.com\nhttps://www.clienttwo.co.uk, clientone.com\nnot an address\nhttp://127.0.0.1');
  assert.deepEqual(r.sites.map((s) => s.domain), ['clientone.com', 'clienttwo.co.uk']);
  assert.equal(r.repeats, 1);
  assert.ok(r.invalid.length >= 2);
});

test('the agency API: a pasted list saved up to the watch limit, one screen, one PDF per client, nobody else\'s', async () => {
  const t = await makeTestCtx({ env: {} });
  const sesFetch = t.ctx.fetch;
  const web = fakeWeb();
  t.ctx.fetch = async (url, init) => (/amazonaws|ses/i.test(String(url)) ? sesFetch(url, init) : web.fetch(url, init));
  const cookie = await signUp(t, 'studio@example.com');
  assert.equal((await handle(t.ctx, call('/projects/api/clients'))).status, 401);
  assert.equal((await handle(t.ctx, call('/projects/api/clients/bulk', { method: 'POST', body: { text: 'a.example' }, cookie, origin: 'https://evil.example' }))).status, 403);
  const before = web.calls.length;
  const b = await handle(t.ctx, call('/projects/api/clients/bulk', { method: 'POST', body: { text: 'client.example.com\nsecond.example.com\nthird.example.com\nnope', watch: true }, cookie }));
  assert.equal(b.status, 201);
  const bj = await b.json();
  assert.equal(bj.added, 3);
  assert.equal(bj.not_watched, 2, 'the free plan watches 1 project');
  assert.equal(bj.invalid.length, 1);
  assert.equal(web.calls.length, before, 'adding checks nothing at once');
  const again = await (await handle(t.ctx, call('/projects/api/clients/bulk', { method: 'POST', body: { text: 'client.example.com' }, cookie }))).json();
  assert.equal(again.added, 0);
  assert.equal(again.already, 1);
  // The weekly check of the watched site (as the project-watch job runs it), and the outside requests it costs.
  const p = await t.ctx.db.prepare("SELECT * FROM projects WHERE target = 'https://client.example.com/'").first();
  assert.equal(p.watched, 1);
  web.calls.length = 0;
  t.ctx.now = () => NOW;
  await recheckAndRecord(t.ctx, p);
  console.log(`one weekly site check: ${web.calls.length} outside requests`);
  assert.ok(web.calls.length <= 15, `one site check made ${web.calls.length} outside requests`);
  const r = await handle(t.ctx, call('/projects/api/clients', { cookie }));
  assert.equal(r.status, 200);
  const { view, limits_text } = await r.json();
  assert.equal(view.sites.length, 3);
  assert.equal(view.sites[0].name, 'client.example.com', 'the checked site with work comes first');
  assert.equal(view.waiting, 2);
  const keys = view.sites[0].todo.map((x) => x.key);
  for (const k of ['api:tag-universal-analytics', 'plugin:old-slider@2.1.0', 'theme:oldtheme@1.0.0', 'cert:client.example.com']) assert.ok(keys.includes(k), k);
  assert.ok(view.sites[0].estimate);
  assert.ok(limits_text.some((s) => /leaves no trace/.test(s)));
  const pdf = await handle(t.ctx, call(`/projects/api/clients/${p.id}/report.pdf`, { cookie }));
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /client-example-com-website-check\.pdf/);
  const other = await signUp(t, 'someone@example.com');
  assert.equal((await handle(t.ctx, call(`/projects/api/clients/${p.id}/report.pdf`, { cookie: other }))).status, 404);
});

test('clientsView: lowest score first, "N clients have the same problem" across versions, changes kept per site', () => {
  const site = (id, name, items, checked = true) => ({ id, kind: 'site', name, target: `https://${name}/`, watched: 1, checked_at: checked ? '2026-12-20T00:00:00Z' : null, result_json: checked ? JSON.stringify({ checked_at: '2026-12-20T00:00:00Z', items }) : null });
  const ua = { key: 'api:tag-universal-analytics', kind: 'api', name: 'Universal Analytics tag', status: 'ended', date: '2023-07-01', fix: 'remove it' };
  const plug = (v) => ({ key: `plugin:old-slider@${v}`, kind: 'library', name: 'WordPress plugin old-slider', version: v, status: 'deprecated' });
  const v = clientsView([
    site(1, 'a.example', [ua]),
    site(2, 'b.example', [ua, plug('2.1.0')]),
    site(3, 'c.example', [plug('1.9.0')]),
    site(4, 'd.example', []),
    site(5, 'e.example', [], false),
    { id: 6, kind: 'repo', name: 'not a site', target: 'x/y' },
  ], [{ project_id: 3, created_at: '2026-12-10T00:00:00Z', change_json: JSON.stringify({ changes: [{ type: 'new', what: 'WordPress plugin old-slider 1.9.0', to: 'deprecated' }] }) }], '2026-12-22');
  assert.deepEqual(v.sites.map((s) => s.name), ['b.example', 'a.example', 'c.example', 'd.example', 'e.example']);
  assert.deepEqual(v.groups.map((g) => `${g.sites.length}:${g.key}`), ['2:api:tag-universal-analytics|ended', '2:plugin:old-slider|deprecated']);
  assert.equal(v.groups[0].headline, '2 clients have the same problem');
  assert.equal(v.sites.find((s) => s.name === 'c.example').changes.length, 1);
  assert.equal(v.waiting, 1);
  assert.equal(problemKey({ key: 'cert:a.example', status: 'scheduled' }), problemKey({ key: 'cert:b.example', status: 'scheduled' }));
  assert.deepEqual(siteHours({ key: 'plugin:x@1', status: 'behind' }), [0.25, 0.5]);
});

test('the client PDF: the agency name, fix first, rough time, what changed and the limits; the sample on the page is current', () => {
  const s = sampleSite('2026-12-20');
  const txt = pdfText(sitePdf(s, { company: 'Acme Web', accent: '#123456', logo: null }, '2026-12-20'));
  for (const w of ['Acme Web', 'Fix first', 'Rough time', 'What changed since last month', 'cannot be seen']) assert.ok(txt.includes(w), w);
  assert.ok(!/scraped/i.test(txt));
  const page = readFileSync(join(root, 'public', 'for-agencies.html'), 'utf8');
  assert.ok(page.includes('sample-client-report.pdf'));
  for (const t of LIMITS_TEXT) assert.ok(page.includes(t.replace(/'/g, '&#39;').replace(/"/g, '&quot;')) || page.includes(t), 'the limits are on the page');
});

test('the client sites page: every control has a tooltip, no "scraped", no model names', () => {
  const html = readFileSync(join(root, 'public', 'projects', 'clients', 'index.html'), 'utf8');
  for (const m of html.matchAll(/<(button|a|input|textarea|select|summary)\b[^>]*>/g)) if (!/type="hidden"/.test(m[0])) assert.match(m[0], /\btitle="[^"]+"/, m[0]);
  const js = readFileSync(join(root, 'public', 'projects', 'clients', 'clients.js'), 'utf8');
  for (const line of js.split('\n').filter((l) => /el\('(button|a|summary)'/.test(l))) assert.match(line, /\btitle\b/, line);
  assert.ok(!/scraped|claude|gpt|gemini/i.test(html + js));
});
