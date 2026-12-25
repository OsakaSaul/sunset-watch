// Row 6609 (Scriptsold suite plan item 7): security headers, HTTPS, mixed content and email DNS. Fake fetch only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixedContent, mailState, pasteLines, hostOf, securityItems, plainHttpState, withoutScripts } from '../src/lib/site-security.js';
import { buildReport } from '../public/scan/report-model.js';

const H = (o) => new Headers(o);
const dnsAnswer = (type, data) => new Response(JSON.stringify({ Status: 0, Answer: data.map((d) => ({ type, data: d })) }), { headers: { 'content-type': 'application/dns-json' } });
// A fake outside world: plain http answers `http`, DNS answers from `dns` ({ 'MX:x.com': [...], 'TXT:x.com': [...] }).
function ctxWith({ http = 'redirect', dns = {} } = {}) {
  const calls = [];
  return {
    calls,
    now: () => Date.parse('2026-12-23T09:00:00Z'),
    fetch: async (url) => {
      calls.push(url);
      if (url.startsWith('http://')) {
        if (http === 'redirect') return new Response(null, { status: 301, headers: { location: url.replace('http://', 'https://') } });
        if (http === 'serves') return new Response('<html>', { status: 200 });
        throw new Error('no answer');
      }
      const u = new URL(url);
      const type = u.searchParams.get('type');
      const name = u.searchParams.get('name');
      const v = dns[`${type}:${name}`];
      if (v === 'fail') return new Response('', { status: 502 });
      return dnsAnswer(type === 'MX' ? 15 : 16, v || []);
    },
  };
}
const GOOD = H({ 'strict-transport-security': 'max-age=63072000', 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'self'" });
const MAIL_OK = { 'MX:shop.com': ['10 mx.shop.com.'], 'TXT:shop.com': ['"v=spf1 include:_spf.google.com ~all"'], 'TXT:_dmarc.shop.com': ['"v=DMARC1; p=quarantine"'] };

test('mixedContent: scripts, stylesheets and frames are active; images passive; comments and localhost ignored', () => {
  const m = mixedContent(`<!-- <script src="http://old.com/x.js"></script> -->
<script src="http://cdn.old.com/a.js"></script><link rel="stylesheet" href="http://cdn.old.com/a.css"><link rel="canonical" href="http://shop.com/">
<iframe src='http://maps.old.com/embed'></iframe><img src="http://img.old.com/p.png"><img src="https://ok.com/p.png"><script src="http://localhost:3000/dev.js"></script>`);
  assert.deepEqual(m.active, ['http://cdn.old.com/a.js', 'http://cdn.old.com/a.css', 'http://maps.old.com/embed']);
  assert.deepEqual(m.passive, ['http://img.old.com/p.png']);
});

test('a clean https site with mail set up gives no lines', async () => {
  const ctx = ctxWith({ dns: MAIL_OK });
  const r = await securityItems(ctx, { headers: GOOD, finalUrl: 'https://shop.com/', html: '<img src="https://shop.com/a.png">', domain: 'shop.com' });
  assert.deepEqual(r.items, []);
  assert.equal(r.read.plain_http, 'redirects');
  assert.equal(ctx.calls.length, 4);   // 1 http read + 3 DNS lookups
});

test('every problem at once: http served, mixed content, headers, no SPF, no DMARC', async () => {
  const ctx = ctxWith({ http: 'serves', dns: { 'MX:shop.com': ['10 mx.shop.com.'], 'TXT:shop.com': ['"google-site-verification=x"'] } });
  const r = await securityItems(ctx, { headers: H({ 'x-vercel-id': 'iad1::abc' }), finalUrl: 'https://www.shop.com/', html: '<script src="http://cdn.old.com/a.js"></script><img src="http://img.old.com/p.png">', domain: 'www.shop.com' });
  const keys = r.items.map((i) => i.key);
  assert.deepEqual(keys, ['sec:http-redirect', 'sec:mixed-active', 'sec:mixed-passive', 'sec:headers:hsts+nosniff+frame', 'sec:spf', 'sec:dmarc']);
  const hdr = r.items.find((i) => i.key.startsWith('sec:headers'));
  assert.match(hdr.fix, /vercel\.json/);
  assert.match(hdr.fix, /Strict-Transport-Security/);
  assert.equal(r.items.find((i) => i.key === 'sec:dmarc').fix.includes('_dmarc.shop.com'), true);   // www. folded to the domain
});

test('not judged: no answers, a failed DNS lookup, a domain without mail servers', async () => {
  const r1 = await securityItems(ctxWith({ http: 'none', dns: { 'MX:shop.com': 'fail', 'TXT:shop.com': 'fail', 'TXT:_dmarc.shop.com': 'fail' } }), { headers: GOOD, finalUrl: 'https://shop.com/', html: '', domain: 'shop.com' });
  assert.deepEqual(r1.items, []);
  assert.equal(r1.read.plain_http, 'unknown');
  assert.equal(r1.read.mail, 'not read');
  const r2 = await securityItems(ctxWith({ dns: {} }), { headers: GOOD, finalUrl: 'https://shop.com/', html: '', domain: 'shop.com' });
  assert.deepEqual(r2.items, []);
  assert.equal(r2.read.mail, 'no mail servers');
  // MX known but the TXT lookup failed: SPF is not judged
  const r3 = await securityItems(ctxWith({ dns: { 'MX:shop.com': ['10 mx.'], 'TXT:shop.com': 'fail', 'TXT:_dmarc.shop.com': ['"v=DMARC1; p=none"'] } }), { headers: GOOD, finalUrl: 'https://shop.com/', html: '', domain: 'shop.com' });
  assert.deepEqual(r3.items, []);
});

test('an http-only site: one HTTPS line, and no header or mixed-content lines', async () => {
  const r = await securityItems(ctxWith({ dns: MAIL_OK }), { headers: H({}), finalUrl: 'http://shop.com/', html: '<script src="http://x.com/a.js"></script>', domain: 'shop.com' });
  assert.deepEqual(r.items.map((i) => i.key), ['sec:https']);
  assert.equal(r.items[0].section, 'broken');
});

test('plainHttpState: a redirect that stays on http is not judged', async () => {
  const ctx = { fetch: async () => new Response(null, { status: 302, headers: { location: 'http://shop.com/home' } }) };
  assert.equal(await plainHttpState(ctx, 'shop.com'), 'unknown');
});

test('pasteLines and hostOf: the line for the host in front of the site', () => {
  assert.equal(hostOf(H({ server: 'nginx/1.24.0' })), 'nginx');
  assert.match(pasteLines('nginx', ['nosniff']), /add_header X-Content-Type-Options "nosniff" always;/);
  assert.match(pasteLines('apache', ['frame']), /Header always set X-Frame-Options "SAMEORIGIN"/);
  assert.match(pasteLines('', ['hsts']), /Strict-Transport-Security: max-age=31536000/);
  assert.equal(mailState([], null, null).sends, false);
});

test('row 6685: the headers of our own Worker never name the host; the fix then gives the line for each server', () => {
  assert.equal(hostOf(H({ 'cf-ray': 'a1-KIX', server: 'cloudflare' })), '');
  assert.equal(hostOf(H({ 'cf-ray': 'a1-KIX', server: 'cloudflare', 'x-vercel-id': 'iad1::x' })), 'vercel');
  const fix = pasteLines('', ['nosniff']);
  assert.match(fix, /^Send this response header: X-Content-Type-Options: nosniff\. In the nginx server block: add_header X-Content-Type-Options "nosniff" always; In \.htaccess or the Apache config: Header always set X-Content-Type-Options "nosniff"\. On Cloudflare: /);
});

test('row 6685: a tag written inside a script or a comment is not on the page', () => {
  const html = '<!-- <img src="http://a.com/1.png"> --><script src="http://a.com/x.js">var t = \'<img src="http://a.com/2.png">\';</script><img src="http://a.com/3.png">';
  assert.equal(withoutScripts(html), '<script src="http://a.com/x.js"></script><img src="http://a.com/3.png">');
  assert.deepEqual(mixedContent(html), { active: ['http://a.com/x.js'], passive: ['http://a.com/3.png'] });
});

test('the report shows security items in their own section with their own title', async () => {
  const ctx = ctxWith({ http: 'serves', dns: MAIL_OK });
  const sec = await securityItems(ctx, { headers: GOOD, finalUrl: 'https://shop.com/', html: '', domain: 'shop.com' });
  const rep = buildReport({ domain: 'shop.com', url: 'https://shop.com/', findings: [], plugins: [], tools: [] }, null, { read: true, items: sec.items, tools: [] });
  const broken = rep.sections.find((s) => s.id === 'broken').items;
  assert.equal(broken.length, 1);
  assert.equal(broken[0].title, 'http://shop.com/ does not move visitors to https');
  assert.match(broken[0].fix, /301/);
});
