// Row 6597: broken links and images, the page and up to 3 of its own pages one level down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLinks, subpagesOf, checkLinks, MAX_CHECKS } from '../src/lib/link-check.js';
import { siteLinks } from '../src/api/site-links.js';
import { fromLinks, linksLine } from '../public/scan/links-model.js';
import { buildReport } from '../public/scan/report-model.js';
import { makeTestCtx } from './helpers/ctx.js';

const HOME = `<html><body>
<nav><a href="/about">About</a> <a href="/blog/">Blog</a> <a href="/private/x">Private</a> <a href="/login">Log in</a> <a href="/brochure.pdf">PDF</a> <a href="/shop">Shop</a> <a href="/contact">Contact</a></nav>
<img src="/img/logo.png"><img src="/img/gone.png"><img src="data:image/png;base64,xx">
<a href="https://partner.example.net/old-page">Partner</a> <a href="https://blocker.example.net/">Blocker</a>
<a href="mailto:a@b.c">Mail</a> <a href="#top">Top</a> <a href="http://localhost:8080/x">Local</a>
</body></html>`;
const PAGES = {
  'https://site.example.org/robots.txt': { status: 200, body: 'User-agent: *\nDisallow: /private/\n' },
  'https://site.example.org/': { status: 200, body: HOME },
  'https://site.example.org/about': { status: 200, body: '<a href="/team">Team</a><a href="/old-team">Old team</a><img src="/img/gone.png">' },
  'https://site.example.org/blog/': { status: 200, body: '<a href="/blog/post-1">Post</a>' },
  'https://site.example.org/shop': { status: 200, body: '<p>no links</p>' },
};
const HEADS = { 'https://site.example.org/img/gone.png': 404, 'https://site.example.org/old-team': 410, 'https://partner.example.net/old-page': 404, 'https://blocker.example.net/': 403, 'https://site.example.org/contact': 301 };

function fakeWeb() {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push(`${init.method || 'GET'} ${u}`);
    if (init.method === 'HEAD') {
      if (u.startsWith('https://down.example.net')) throw new Error('timeout');
      return new Response(null, { status: HEADS[u] || 200, headers: HEADS[u] === 301 ? { location: '/contact-us' } : {} });
    }
    const p = PAGES[u];
    if (!p) return new Response('no', { status: 404 });
    return new Response(p.body, { status: p.status });
  };
  return { fetch, calls };
}

test('readLinks and subpagesOf: absolute, once each; own plain pages only, robots and login pages left out', () => {
  const r = readLinks(HOME, 'https://site.example.org/');
  assert.ok(r.images.includes('https://site.example.org/img/gone.png'));
  assert.ok(!r.images.some((u) => u.startsWith('data:')));
  assert.ok(!r.links.some((u) => /^mailto|#top/.test(u)));
  assert.deepEqual(subpagesOf(r.links, 'https://site.example.org/', 'User-agent: *\nDisallow: /private/\n'), ['https://site.example.org/about', 'https://site.example.org/blog/', 'https://site.example.org/shop']);
});

test('row 6685: an image or link built in script code is not read (ritekit.com/api-demo)', () => {
  const page = `<img src="/real.png"><script>
	// 		return '<div> <img width="150" src="/assets/img/common/fonts/' +
	// 									escape(item.value) + '.png"> </div>';
	el.innerHTML = '<a href="/made-up">x</a>';
</script ><a href="/after">After</a>`;
  assert.deepEqual(readLinks(page, 'https://site.example.org/'), { links: ['https://site.example.org/after'], images: ['https://site.example.org/real.png'] });
});

test('checkLinks: 404 and 410 are broken, a refusal is not; pages read are not re-checked; private hosts never', async () => {
  const t = await makeTestCtx();
  const web = fakeWeb();
  t.ctx.fetch = web.fetch;
  const x = await checkLinks(t.ctx, 'https://site.example.org/');
  assert.equal(x.read, true);
  assert.deepEqual(x.pages, ['/', '/about', '/blog/', '/shop']);
  const broken = Object.fromEntries(x.broken.map((b) => [b.url, b]));
  assert.equal(broken['https://site.example.org/img/gone.png'].kind, 'image');
  assert.deepEqual(broken['https://site.example.org/img/gone.png'].on, ['/', '/about']);
  assert.equal(broken['https://site.example.org/old-team'].status, 410);
  assert.equal(broken['https://partner.example.net/old-page'].own, false);
  assert.ok(!broken['https://blocker.example.net/'], 'a 403 was called broken');
  assert.ok(!broken['https://site.example.org/contact'], 'a redirect was called broken');
  assert.equal(x.refused, 1);
  assert.equal(x.robots_skipped, 1, 'the robots-closed /private/x was checked');
  assert.ok(!web.calls.some((c) => c.includes('localhost')), 'a private host was fetched');
  assert.ok(!web.calls.includes('HEAD https://site.example.org/about'), 'a page already read was checked again');
  assert.ok(web.calls.length <= 50, `outside reads ${web.calls.length} past the Workers limit`);
});

test('checkLinks: at most 40 checks, the rest counted; a dead host is "no answer", not broken', async () => {
  const t = await makeTestCtx();
  const many = Array.from({ length: 60 }, (_, i) => `<a href="https://down.example.net/p${i}">x</a>`).join('');
  const calls = [];
  t.ctx.fetch = async (url, init = {}) => { calls.push(url); if (init.method === 'HEAD') throw new Error('timeout'); return String(url).endsWith('/robots.txt') ? new Response('', { status: 404 }) : new Response(many, { status: 200 }); };
  const x = await checkLinks(t.ctx, 'https://lots.example.org/');
  assert.equal(x.checked, MAX_CHECKS);
  assert.equal(x.more, 20);
  assert.equal(x.no_answer, MAX_CHECKS);
  assert.equal(x.broken.length, 0);
  assert.ok(calls.length <= 50);
});

test('report: images, own links and outside links as "Broken now" lines; the status line says what was not judged', () => {
  const links = { read: true, pages: ['/', '/about'], checked: 12, refused: 1, no_answer: 1, more: 0, broken: [
    { url: 'https://s.org/img/a.png', status: 404, kind: 'image', own: true, on: ['/'] },
    { url: 'https://s.org/old', status: 410, kind: 'link', own: true, on: ['/about'] },
    { url: 'https://x.net/gone', status: 404, kind: 'link', own: false, on: ['/'] },
  ] };
  const items = fromLinks(links);
  assert.deepEqual(items.map((i) => i.title), ['1 image does not load', '1 link to your own pages leads to a missing page', '1 link to other sites leads to a missing page']);
  assert.ok(items.every((i) => i.section === 'broken' && i.todo));
  assert.match(items[0].seen, /https:\/\/s\.org\/img\/a\.png \(404, on \/\)/);
  const r = buildReport({ domain: 's.org', findings: [], plugins: [] }, null, null, links);
  assert.equal(r.counts.broken, 3);
  assert.deepEqual(fromLinks(null), []);
  assert.deepEqual(fromLinks({ read: false }), []);
  assert.match(linksLine(links), /12 addresses checked on 2 pages .* 3 not found\. 2 refused the check or did not answer/);
  assert.ok(!/pricing|\$\d|per month/i.test(items.map((i) => i.title + i.why + i.fix).join(' ')));
});

test('POST /scan/api/links: needs a fresh scan, refuses other origins and removed sites, keeps the result a day', async () => {
  const t = await makeTestCtx();
  const web = fakeWeb();
  t.ctx.fetch = web.fetch;
  const post = (url, origin = 'https://scriptsold.com') => new Request('https://scriptsold.com/scan/api/links', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ url }) });
  assert.equal((await siteLinks(t.ctx, post('site.example.org'))).status, 409);
  assert.equal((await siteLinks(t.ctx, post('site.example.org', 'https://evil.example.net'))).status, 403);
  const now = new Date(t.ctx.now()).toISOString();
  await t.ctx.db.prepare('INSERT INTO site_scans (domain, scanned_at, result_json, reviewed, removed) VALUES (?, ?, ?, 0, 0)').bind('site.example.org', now, JSON.stringify({ domain: 'site.example.org', url: 'https://site.example.org/', findings: [] })).run();
  const first = await (await siteLinks(t.ctx, post('site.example.org'))).json();
  assert.equal(first.cached, false);
  assert.equal(first.links.broken.length, 3);
  const n = web.calls.length;
  const again = await (await siteLinks(t.ctx, post('https://www.site.example.org/'))).json();
  assert.equal(again.cached, true);
  assert.equal(web.calls.length, n, 'the kept result read the site again');
  await t.ctx.db.prepare('UPDATE site_scans SET removed = 1 WHERE domain = ?').bind('site.example.org').run();
  assert.equal((await siteLinks(t.ctx, post('site.example.org'))).status, 410);
});
