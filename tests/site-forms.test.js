// Row 6598 (Scriptsold suite plan item 6): forms that send nowhere. Fake fetch only; nothing is ever sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formsOf, formTargetState, formItems, MAX_FORMS } from '../src/lib/site-forms.js';
import { siteExtras } from '../src/lib/site-extra.js';
import { diffItems } from '../src/lib/project-check.js';
import { buildReport } from '../public/scan/report-model.js';

const NOW = Date.parse('2026-12-23T09:00:00Z');
const BASE = 'https://client.com/contact';
const PAGE = `<html><body>
<form role="search" action="/search"><input name="q"></form>
<form action="/" method="get"><input name="s"></form>
<form action="/wp-login.php" method="post"><input type="password" name="pwd"></form>
<form id="contact" action="https://formspree.io/f/abcd1234" method="POST"><input name="email"><button>Send</button></form>
<form name="newsletter" action="https://client.us1.list-manage.com/subscribe/post?u=1&amp;id=2" method="post"><input name="EMAIL"></form>
<form action="/old-contact.php" method="post"><input name="msg"></form>
<form action="#" method="post"></form>
<form action="javascript:void(0)"></form>
<form action="http://127.0.0.1/x" method="post"></form>
<form action="https://formspree.io/f/abcd1234?x=1" method="post"></form>
</body></html>`;

test('formsOf: keeps contact and sign-up targets; skips search, log-in, same page, script, IP and repeats', () => {
  const f = formsOf(PAGE, BASE);
  assert.deepEqual(f.map((x) => x.key), ['https://formspree.io/f/abcd1234', 'https://client.us1.list-manage.com/subscribe/post', 'https://client.com/old-contact.php']);
  assert.equal(f[0].label, 'contact');
  assert.equal(f[1].label, 'newsletter');
  assert.equal(f[1].url, 'https://client.us1.list-manage.com/subscribe/post?u=1&id=2');
});

test('formTargetState: only 404 and 410 count as gone; 405, 500, redirects and no answer do not', async () => {
  const at = (status) => ({ fetch: async () => new Response('', { status }) });
  const f = { url: 'https://formspree.io/f/abcd1234' };
  assert.equal(await formTargetState(at(404), f), 'gone:404');
  assert.equal(await formTargetState(at(410), f), 'gone:410');
  for (const s of [200, 301, 405, 500, 503]) assert.equal(await formTargetState(at(s), f), 'ok', String(s));
  assert.equal(await formTargetState({ fetch: async () => { throw new Error('timeout'); } }, f), 'unknown');
});

test('formItems: one GET per form, at most 3, never a POST; a dead target is a Broken now item', async () => {
  const calls = [];
  const fetch = async (u, init = {}) => {
    calls.push(`${init.method || 'GET'} ${u}`);
    if (String(u).startsWith('https://formspree.io/')) return new Response('Form not found', { status: 404 });
    if (String(u).includes('old-contact')) throw new Error('no answer');
    return new Response('', { status: 405 });
  };
  const r = await formItems({ now: () => NOW, fetch }, PAGE, BASE);
  assert.equal(calls.length, MAX_FORMS);
  assert.ok(calls.every((c) => c.startsWith('GET ')));
  assert.equal(r.seen, 3);
  assert.equal(r.unknown, 1);
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.equal(it.key, 'form:https://formspree.io/f/abcd1234');
  assert.equal(it.status, 'ended');
  assert.match(it.name, /^The form "contact", which sends to formspree\.io$/);
  assert.match(it.note, /answers 404 \(not found\).*nothing was filled in or sent/);
  const rep = buildReport({ domain: 'client.com', findings: [], plugins: [], tools: [] }, null, { read: true, items: r.items, tools: [] });
  const line = rep.sections.find((s) => s.id === 'broken').items.find((i) => /formspree/.test(i.title));
  assert.ok(line, 'shown under Broken now');
  assert.match(line.title, /leads nowhere$/);
});

test('a page with no forms makes no request for forms', async () => {
  const calls = [];
  const r = await formItems({ fetch: async (u) => { calls.push(u); return new Response(''); } }, '<html><p>hi</p></html>', BASE);
  assert.deepEqual([r.items, r.seen, calls.length], [[], 0, 0]);
});

test('siteExtras carries the dead form, and the weekly watch mails it once when it first breaks', async () => {
  const fetch = async (u) => (String(u).startsWith('https://formspree.io/') ? new Response('', { status: 404 }) : new Response('[]', { status: 404 }));
  const html = '<form id="contact" action="https://formspree.io/f/abcd1234" method="post"></form>';
  const x = await siteExtras({ now: () => NOW, fetch }, { html, base: 'https://client.com/', assets: [], domain: 'client.com', isWordPress: false });
  assert.deepEqual(x.items.map((i) => `${i.key}=${i.status}`), ['form:https://formspree.io/f/abcd1234=ended']);
  assert.equal(x.forms_seen, 1);
  const ch = diffItems([], x.items);
  assert.equal(ch.length, 1);
  assert.deepEqual(diffItems(x.items, x.items), []);
});
