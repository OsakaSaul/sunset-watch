// Row 6256: "Everything you depend on": one deduplicated list from the code, the website and hand-added tools, with
// end dates only beside their source, a 12-month timeline, filters, CSV, and the register and exit plans reading it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dependencyList, parseToolList, cleanTool, normDate, registerItems, dependenciesCsv, csvRows, normName } from '../src/lib/dependencies.js';
import { siteScan } from '../src/api/site-scan.js';
import { handle } from '../src/worker.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';

const code = {
  checked_at: '2026-12-21T02:00:00.000Z',
  items: [
    { key: 'api:proxycurl', kind: 'api', name: 'Proxycurl API', status: 'ended', date: '2025-07-04', note: 'Shut down.', url: 'https://nubela.co/blog/goodbye-proxycurl/', where: 'src/a.js:3' },
    { key: 'pkg:npm:stripe@14.0.0', kind: 'package', eco: 'npm', name: 'stripe', version: '14.0.0', status: 'ok', date: '', url: 'https://www.npmjs.com/package/stripe' },
    { key: 'pkg:npm:request@2.88.0', kind: 'package', eco: 'npm', name: 'request', version: '2.88.0', status: 'deprecated', date: '2026-12-21', note: 'request has been deprecated', url: 'https://www.npmjs.com/package/request', fix: '' },
    { key: 'pkg:npm:jquery@3.6.0', kind: 'package', eco: 'npm', name: 'jquery', version: '3.6.0', status: 'ok', date: '', url: 'https://www.npmjs.com/package/jquery' },
    { key: 'rt:nodejs@18', kind: 'runtime', name: 'nodejs', version: '18', status: 'scheduled', date: '2027-04-30', url: 'https://endoflife.date/nodejs', fix: 'move to nodejs 24' },
    { key: 'rt:python@3.12', kind: 'runtime', name: 'python', version: '3.12', status: 'unknown', date: '', url: 'https://endoflife.date/python' },
  ],
};
const site = {
  checked_at: '2026-12-20T02:00:00.000Z',
  items: [
    { key: 'lib:jquery@1.12.4', kind: 'library', name: 'jQuery', version: '1.12.4', status: 'ended', date: '2016-01-08', url: 'https://endoflife.date/jquery', fix: 'update to 3.7.1' },
    { key: 'tool:stripe', kind: 'tool', name: 'Stripe', cat: 'payments', domain: 'stripe.com', status: 'ok', date: '', url: '', note: 'Seen on the site: js.stripe.com' },
    { key: 'tool:intercom', kind: 'tool', name: 'Intercom', cat: 'chat', domain: 'intercom.com', status: 'ok', date: '', url: '', note: 'Seen on the site: widget.intercom.io' },
  ],
};
const tools = [
  { id: 'a1', name: 'Stripe', website: 'stripe.com', category: 'payments', renewal: '2027-02-01', cost: 25, owner: 'Ana' },
  { id: 'a2', name: 'Hetzner', website: 'hetzner.com', category: 'hosting', cost: 40 },
  { id: 'a3', name: 'Old CRM', category: 'tool', end_date: '2027-01-31' },
];
const proj = { id: 1, kind: 'repo', name: 'octo/shop', target: 'octo/shop' };
const siteProj = { id: 2, kind: 'site', name: 'shop.example.com', target: 'https://shop.example.com/' };

test('dependencies: one line per thing, places joined, dates only with a source', () => {
  const l = dependencyList({ project: proj, result: code, site: { project: siteProj, result: site }, tools, owners: { 'n:request': 'Bo' }, today: '2026-12-22' });
  const by = (n) => l.lines.find((x) => x.name === n);
  // Stripe: package in the code, script on the site, and the tool added by hand = one line, three places
  const stripe = by('Stripe');
  assert.ok(stripe, l.lines.map((x) => x.name).join(','));
  assert.deepEqual(stripe.places.map((p) => p.from), ['code', 'website', 'you']);
  assert.equal(stripe.owner, 'Ana');
  assert.equal(stripe.renewal, '2027-02-01');
  assert.equal(l.lines.filter((x) => /stripe/i.test(x.name)).length, 1);
  // jquery package and jQuery on the site: one line, both versions, the site's sourced end date
  const jq = l.lines.find((x) => /jquery/i.test(x.name));
  assert.deepEqual(jq.versions.sort(), ['1.12.4', '3.6.0']);
  assert.equal(jq.end.date, '2016-01-08');
  assert.equal(jq.end.source, 'https://endoflife.date/jquery');
  assert.equal(jq.when, 'past');
  // a deprecated package has no end date: its date is the day it was read
  const req = by('request');
  assert.equal(req.end, null);
  assert.equal(req.when, 'unknown');
  assert.equal(req.owner, 'Bo');
  // a runtime not checked yet shows no date either
  assert.equal(by('python').end, null);
  // a runtime with an announced end: date and its source
  assert.equal(by('nodejs').end.date, '2027-04-30');
  assert.equal(by('nodejs').when, 'soon', '129 days');
  assert.deepEqual(by('nodejs').switch_to.map((s) => s.name), ['nodejs 24']);
  // a hand-typed end date without a page: "your entry"
  assert.equal(by('Old CRM').end.label, 'your entry');
  assert.equal(by('Old CRM').when, 'soon');
  // every shown date has a source or is the person's own entry
  for (const x of l.lines) if (x.end) assert.ok(x.end.source || x.end.label === 'your entry', x.name);
  // website tools offer switches from the alternatives list, never themselves
  assert.ok(by('Intercom').switch_to.length > 0);
  assert.ok(!by('Intercom').switch_to.some((s) => s.name === 'Intercom'));
  // counts and filters
  assert.equal(l.counts.all, l.lines.length);
  assert.equal(l.counts.past + l.counts.soon + l.counts.later + l.counts.unknown, l.counts.all);
  assert.equal(l.lines[0].when, 'past', 'past first');
  assert.equal(l.monthly_total, 65);
  assert.deepEqual(l.sources.website, { name: 'shop.example.com', checked_at: '2026-12-20T02:00:00.000Z' });
});

test('dependencies: the 12-month timeline holds ends with their source and renewals', () => {
  const l = dependencyList({ project: proj, result: code, site: { project: siteProj, result: site }, tools, today: '2026-12-22' });
  assert.equal(l.timeline.length, 12);
  assert.equal(l.timeline[0].month, '2026-12');
  assert.equal(l.timeline[11].month, '2027-11');
  const jan = l.timeline.find((m) => m.month === '2027-01');
  assert.deepEqual(jan.events.map((e) => [e.type, e.name, e.label]), [['end', 'Old CRM', 'your entry']]);
  const feb = l.timeline.find((m) => m.month === '2027-02');
  assert.deepEqual(feb.events.map((e) => [e.type, e.name]), [['renewal', 'Stripe']]);
  const apr = l.timeline.find((m) => m.month === '2027-04');
  assert.deepEqual(apr.events.map((e) => [e.type, e.name, e.source]), [['end', 'nodejs', 'https://endoflife.date/nodejs']]);
  // nothing already past goes on the timeline
  assert.ok(!l.timeline.some((m) => m.events.some((e) => e.date < '2026-12-22')));
});

test('dependencies: pasted lists and CSV with a header, dates, costs, errors in plain words', () => {
  const a = parseToolList('Slack, slack.com, 2027-03-01, 87, Ana\nHetzner, hetzner.com, , 40, Ops\nNotion');
  assert.deepEqual(a.errors, []);
  assert.deepEqual(a.tools.map((t) => [t.name, t.website || '', t.renewal || '', t.cost ?? null, t.owner || '']), [['Slack', 'slack.com', '2027-03-01', 87, 'Ana'], ['Hetzner', 'hetzner.com', '', 40, 'Ops'], ['Notion', '', '', null, '']]);
  const b = parseToolList('Tool;Category;Renews;Monthly cost;Owner;End date;Source\n"Mongo, Atlas";Database;2027/5/1;"1,200.50";Kai;2027-09;https://example.org/eol\nX;;31/12/2027;;;;');
  assert.equal(b.tools.length, 1);
  assert.deepEqual(b.tools[0], { id: b.tools[0].id, name: 'Mongo, Atlas', category: 'database', renewal: '2027-05-01', end_date: '2027-09-01', end_source: 'https://example.org/eol', cost: 1200.5, owner: 'Kai' });
  assert.match(b.errors[0], /not a date; write it as yyyy-mm-dd/);
  assert.equal(normDate('2027-02-30'), null);
  assert.equal(cleanTool({ name: 'A', website: 'not a site' }).error, 'Line 1 (A): "not a site" is not a website address.');
  assert.equal(cleanTool({ name: 'A', end_source: 'javascript:alert(1)' }).error, 'Line 1 (A): the source of the end date must be a web address.');
  assert.deepEqual(csvRows('a,"b ""q""",c\r\n\r\nd'), [['a', 'b "q"', 'c'], ['d']]);
  assert.equal(normName('@stripe/stripe-js'), 'stripe');
  assert.equal(normName('Proxycurl API'), 'proxycurl');
});

test('dependencies: CSV export keeps sources and defuses spreadsheet formulas; register items carry hand tools', () => {
  const l = dependencyList({ project: proj, result: code, tools: [{ id: 'z', name: '=HYPERLINK("http://x")', category: 'tool' }], today: '2026-12-22' });
  const csv = dependenciesCsv(l, { project: 'octo/shop' });
  assert.ok(csv.startsWith('# Scriptsold: everything octo/shop depends on, 2026-12-22.'));
  assert.ok(csv.includes('"\'=HYPERLINK(""http://x"")"'), 'formula defused');
  assert.ok(csv.includes('2027-04-30,https://endoflife.date/nodejs,'));
  const r = registerItems(code, { site: { name: 'shop.example.com', items: site.items }, tools, today: '2026-12-22' });
  const hand = r.items.filter((i) => i.hand);
  assert.deepEqual(hand.map((i) => [i.name, i.kind, i.status]), [['Stripe', 'tool', 'unknown'], ['Hetzner', 'tool', 'unknown'], ['Old CRM', 'tool', 'scheduled']]);
  assert.ok(r.items.some((i) => i.key === 'tool:intercom' && i.where === 'website shop.example.com'));
  assert.equal(r.items.length, code.items.length + site.items.length + tools.length);
});

test('website check: the tools a page loads come back with the scan, from the same page (no extra fetch)', async () => {
  const t = await makeTestCtx();
  const calls = [];
  t.ctx.fetch = async (url) => {
    calls.push(String(url));
    if (String(url) === 'https://tools.example.com/robots.txt') return new Response('', { status: 404 });
    if (String(url) === 'https://tools.example.com/') return new Response('<script src="https://widget.intercom.io/widget/abc"></script><script src="https://js.stripe.com/v3/"></script><script async src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>', { status: 200, headers: { 'x-vercel-id': 'x' } });
    return new Response('no', { status: 404 });
  };
  const res = await siteScan(t.ctx, new Request('https://scriptsold.com/scan/api/site', { method: 'POST', headers: { origin: 'https://scriptsold.com', 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' }, body: JSON.stringify({ url: 'tools.example.com' }) }));
  const j = await res.json();
  const names = j.result.tools.map((x) => x.name);
  assert.ok(names.includes('Intercom'), names.join(','));
  assert.ok(names.includes('Stripe'), names.join(','));
  assert.ok(!j.result.tools.some((x) => x.cat === 'tags'), 'tag managers are not tools of their own');
  assert.deepEqual(calls.filter((u) => u.startsWith('https://tools.example.com')).sort(), ['https://tools.example.com/', 'https://tools.example.com/robots.txt']);
});

// ---------- the API ----------
const SITE = 'https://scriptsold.com';
function req(path, { method = 'POST', body, cookie, origin = SITE } = {}) {
  const h = { 'cf-connecting-ip': '203.0.113.9' };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h['content-type'] = 'application/json';
  return new Request(`${SITE}${path}`, { method, headers: h, body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined });
}
async function signUp(t, email) {
  await handle(t.ctx, req('/projects/api/signin', { body: { email } }));
  await t.flush();
  const token = tokenFromText(t.ses.last().body.Content.Simple.Body.Text.Data, 'https://scriptsold.com/projects/#confirm=');
  return (await handle(t.ctx, req('/projects/api/confirm', { body: { token } }))).headers.get('set-cookie').split(';')[0];
}
async function addProject(t, email, kind, name, target, result) {
  const sub = await t.db.prepare('SELECT id FROM subscribers WHERE email = ?').bind(email).first();
  const now = '2026-12-22T03:00:00.000Z';
  return t.db.prepare('INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *').bind(sub.id, kind, name, target, kind === 'manifest' ? JSON.stringify({ files: ['package.json'], packages: [] }) : '{}', JSON.stringify(result), result.checked_at, now, now).first();
}

test('dependencies api: list, paste, link a website, owners, CSV; own projects only; register and pack read it', async () => {
  const t = await makeTestCtx({ start: '2026-12-22T03:00:00.000Z' });
  const cookie = await signUp(t, 'ops@example.com');
  const p = await addProject(t, 'ops@example.com', 'manifest', 'package.json', '', code);
  const s = await addProject(t, 'ops@example.com', 'site', 'shop.example.com', 'https://shop.example.com/', site);
  const base = `/projects/api/projects/${p.id}`;
  const g = await (await handle(t.ctx, req(`${base}/dependencies`, { method: 'GET', cookie }))).json();
  assert.equal(g.ok, true);
  assert.deepEqual(g.sites, [{ id: s.id, name: 'shop.example.com' }]);
  assert.equal(g.list.sources.website, null);
  assert.equal(g.list.lines.length, 6);
  // same-origin only, signed in only
  assert.equal((await handle(t.ctx, req(`${base}/dependencies`, { body: { paste: 'A' }, cookie, origin: 'https://evil.example' }))).status, 403);
  assert.equal((await handle(t.ctx, req(`${base}/dependencies`, { method: 'GET' }))).status, 401);
  // paste, then link the website: Stripe from code, site and hand is one line
  const a = await (await handle(t.ctx, req(`${base}/dependencies`, { body: { paste: 'Stripe, stripe.com, 2027-02-01, 25, Ana\nHetzner, hetzner.com, , 40\nBad, nope, 2027-13-01' }, cookie }))).json();
  assert.equal(a.added, 2);
  assert.equal(a.errors.length, 1);
  const b = await (await handle(t.ctx, req(`${base}/dependencies`, { body: { site_id: s.id }, cookie }))).json();
  assert.equal(b.site_id, s.id);
  const stripe = b.list.lines.filter((l) => /stripe/i.test(l.name));
  assert.equal(stripe.length, 1);
  assert.deepEqual(stripe[0].places.map((x) => x.from), ['code', 'website', 'you']);
  assert.equal(b.list.monthly_total, 65);
  // pasting the same tool again adds nothing
  assert.equal((await (await handle(t.ctx, req(`${base}/dependencies`, { body: { paste: 'Stripe, stripe.com' }, cookie }))).json()).added, 0);
  // an owner on a line from the code
  const o = await (await handle(t.ctx, req(`${base}/dependencies`, { body: { owners: { 'n:request': 'Bo', 'bad key': 'x' } }, cookie }))).json();
  assert.equal(o.list.lines.find((l) => l.name === 'request').owner, 'Bo');
  // the manifest's own inputs are kept
  const row = await t.db.prepare('SELECT inputs_json FROM projects WHERE id = ?').bind(p.id).first();
  const inputs = JSON.parse(row.inputs_json);
  assert.deepEqual(inputs.files, ['package.json']);
  assert.equal(inputs.tools.length, 2);
  assert.equal(inputs.site_project, s.id);
  // CSV, on every plan
  const csv = await handle(t.ctx, req(`${base}/export.dependencies.csv`, { method: 'GET', cookie }));
  assert.equal(csv.status, 200);
  const text = await csv.text();
  assert.ok(text.includes('Hetzner'));
  assert.ok(text.includes('https://endoflife.date/jquery'));
  // another account's website cannot be linked, nor its project read
  const other = await signUp(t, 'x@example.com');
  const s2 = await addProject(t, 'x@example.com', 'site', 'other.example.com', 'https://other.example.com/', site);
  assert.equal((await handle(t.ctx, req(`${base}/dependencies`, { body: { site_id: s2.id }, cookie }))).status, 400);
  assert.equal((await handle(t.ctx, req(`${base}/dependencies`, { method: 'GET', cookie: other }))).status, 404);
  // a watched company has no list
  const v = await addProject(t, 'ops@example.com', 'vendor', 'stripe.com', 'stripe.com', { checked_at: '2026-12-22T00:00:00.000Z', items: [] });
  assert.equal((await handle(t.ctx, req(`/projects/api/projects/${v.id}/dependencies`, { method: 'GET', cookie }))).status, 404);
  // the DORA fields offer the hand-added tools as providers
  const c = await (await handle(t.ctx, req(`${base}/compliance`, { method: 'GET', cookie }))).json();
  assert.deepEqual(c.services.map((x) => x.name), ['Proxycurl API', 'Stripe', 'Hetzner']);
  // the owner's exit pack (Pro) reads the list: hand tools and the website's tools are in its register
  await t.db.prepare("UPDATE subscribers SET plan = 'pro' WHERE email = 'ops@example.com'").run();
  const pack = await handle(t.ctx, req(`${base}/export.exit-pack.zip`, { method: 'GET', cookie }));
  assert.equal(pack.status, 200);
  const bytes = new Uint8Array(await pack.arrayBuffer());
  const body = new TextDecoder('latin1').decode(bytes);
  assert.ok(body.includes('Hetzner'), 'hand tool in the register');
  assert.ok(body.includes('Intercom'), 'website tool in the register');
  // deleting the website project leaves the list working (the link just finds nothing)
  await t.db.prepare('DELETE FROM projects WHERE id = ?').bind(s.id).run();
  const after = await (await handle(t.ctx, req(`${base}/dependencies`, { method: 'GET', cookie }))).json();
  assert.equal(after.list.sources.website, null);
});
