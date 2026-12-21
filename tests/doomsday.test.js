// Row 6064: the Doomsday Check (scriptsold.com/doomsday). FoxAPIs is stubbed: no test reaches another site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { resolveCompany, doomsdayLimits, carryTags, untilText, nextDoom } from '../src/api/doomsday.js';
import { doomsdayJob, nextDomain } from '../src/jobs/doomsday.js';
import { WELL_KNOWN, WELL_KNOWN_LIST } from '../src/lib/doomsday-domains.js';
import { VENDOR_API, vendorsOfResult } from '../src/lib/vendor-risk.js';
import { checkProject } from '../src/lib/project-check.js';
import { CARDS } from '../scripts/doomsday-og.mjs';
import { makeTestCtx } from './helpers/ctx.js';

const SITE = 'https://scriptsold.com';
const KEY = { FOXAPIS_INTERNAL_KEY: 'internal-test-key' };

function stubFoxapis(t, signs = {}) {
  const calls = [];
  const ses = t.ctx.fetch;
  t.ctx.fetch = async (url, init) => {
    if (String(url) === VENDOR_API) {
      const d = JSON.parse(init.body).domain;
      calls.push(d);
      const n = signs[d] ?? 1;
      const signals = Array.from({ length: n }, (_, i) => ({ type: i ? 'executive_departure' : 'layoff_notice', date: `2026-12-1${i}`, source_url: `https://records.example/${d}/${i}`, sentence: 'x' }));
      return new Response(JSON.stringify({ summary: '', warning_signs: n, checks_run: 4, signals, credits_charged: 10 }), { status: 200 });
    }
    if (String(url).startsWith('https://rdap.org/')) return new Response('{}', { status: 404 });
    return ses(url, init);
  };
  return calls;
}
async function stored(t, domain, signs, { url = true, name = domain } = {}) {
  const signals = Array.from({ length: signs }, (_, i) => ({ kind: i ? 'executive_departure' : 'layoff_notice', date: `2026-11-0${i + 1}`, url: url ? `https://records.example/${domain}/${i}` : '', text: '' }));
  await t.db.prepare('INSERT INTO vendor_risk (domain, name, warning_signs, checks_run, summary, signals_json, checked_at, tier) VALUES (?, ?, ?, 4, ?, ?, ?, ?)').bind(domain, name, signs, '', JSON.stringify(signals), t.clock.iso(), signs >= 2 ? 'at_risk' : signs ? 'watch' : 'healthy').run();
}
const get = (t, path, host = 'scriptsold.com') => handle(t.ctx, new Request(`https://${host}${path}`, { headers: { 'cf-connecting-ip': '203.0.113.7' } }));
const post = (t, path, body = '', ip = '203.0.113.7') => handle(t.ctx, new Request(`${SITE}${path}`, { method: 'POST', headers: { 'cf-connecting-ip': ip, 'content-type': 'application/x-www-form-urlencoded' }, body }));

test('doomsday: a company name or a website becomes one domain', () => {
  assert.deepEqual(resolveCompany('Stripe'), { domain: 'stripe.com' });
  assert.deepEqual(resolveCompany('https://API.Dropbox.com/2/files'), { domain: 'dropbox.com' });
  assert.deepEqual(resolveCompany('notion.so'), { domain: 'notion.so' });
  assert.ok(resolveCompany('zzqqxx').error.includes('Type its domain'));
  assert.ok(resolveCompany('').error);
  assert.equal(WELL_KNOWN.size, 500);
  assert.equal(new Set(WELL_KNOWN_LIST).size, 500);
});

test('doomsday: the landing page has the one box, tooltips, no data-source names and no prices', async () => {
  const t = await makeTestCtx();
  const r = await get(t, '/doomsday');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<h1>Is the end coming for a part of your stack\?<\/h1>/);
  assert.match(html, /What the check does/);
  assert.match(html, /class="art-ph"/);
  assert.match(html, /<form class="box" method="post" action="\/doomsday\/check"/);
  assert.match(html, /<meta name="robots" content="index, follow">/);
  assert.match(html, /og:image" content="https:\/\/scriptsold\.com\/doomsday\/og\/unknown-0\.png"/);
  assert.doesNotMatch(html, /Signals, not an announcement|signals|landscape|seamless/i);
  // Row 6146: the film title may be named (Saul); Marvel only in the not-affiliated line; no studio or character names.
  assert.doesNotMatch(html.replace('Not affiliated with Marvel or Disney.', ''), /Marvel|Disney|Iron Man|Captain America|Doctor Doom/);
  assert.doesNotMatch(html, /Healthy means|At risk means/, 'no verdict explainer before a check');
  for (const tag of html.match(/<(button|input|a)\b[^>]*>/g)) if (!/type="hidden"|rel="canonical"/.test(tag)) assert.match(tag, /title="/, `no tooltip: ${tag}`);
  assert.doesNotMatch(html, /FoxAPIs|OpenAI|Anthropic|Crunchbase|SEC EDGAR|WARN Act|\$\s?\d|per month|our pricing|pricing plans?\b/i);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  // watch.scriptsold.com sends people to the one home
  const w = await get(t, '/doomsday/stripe.com', 'watch.scriptsold.com');
  assert.equal(w.status, 301);
  assert.equal(w.headers.get('location'), 'https://scriptsold.com/doomsday/stripe.com');
});

test('doomsday: a result shows the meter, each sign with its record, the share card, both next steps; indexed only when it should be', async () => {
  const t = await makeTestCtx();
  await stored(t, 'stripe.com', 1, { name: 'Stripe' });
  await stored(t, 'dropbox.com', 3);
  await stored(t, 'tiny-vendor.example', 2);
  await stored(t, 'twilio.com', 0);
  const r = await get(t, '/doomsday/stripe.com');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<p class="tier"[^>]*>Threat level: Watch<\/p>/);
  assert.match(html, /1 warning sign</);
  assert.match(html, /Watch means one warning sign/);
  assert.match(html, /<span class="t">Layoff notice filed 2026-11-01<\/span>[\s\S]*?<a href="https:\/\/records\.example\/stripe\.com\/0"[^>]*>Where we found it<\/a>/);
  assert.match(html, /What we checked[\s\S]*Its public status page/);
  assert.doesNotMatch(html, /Signals, not an announcement/);
  assert.match(html, /og:image" content="https:\/\/scriptsold\.com\/doomsday\/og\/watch-1\.png"/);
  assert.match(html, /<title>Stripe on the doomsday clock: Watch, 1 warning sign<\/title>/);
  assert.match(html, /Assemble your exit plan/);
  assert.match(html, /href="https:\/\/scriptsold\.com\/projects\/\?watch_company=stripe\.com"[^>]*>Watch Stripe</);
  assert.match(html, /href="https:\/\/scriptsold\.com\/scan\/"[^>]*>Check the APIs your code calls</);
  assert.match(html, /content="index, follow"/, 'well known, with a sourced sign');
  assert.doesNotMatch(html, /Check it now/, 'a fresh answer needs no button');
  const drop = await (await get(t, '/doomsday/dropbox.com')).text();
  assert.match(drop, /At risk/);
  assert.match(drop, /og\/at_risk-3\.png/);
  const tiny = await get(t, '/doomsday/tiny-vendor.example');
  assert.equal(tiny.headers.get('x-robots-tag'), 'noindex, follow', 'not on the well-known list');
  assert.match(await (await get(t, '/doomsday/twilio.com')).text(), /content="noindex, follow"[\s\S]*Healthy[\s\S]*0 warning signs[\s\S]*Nothing\. We checked the four places below/, 'no sign: thin, not indexed');
  // checked, but no record at all: said so, not "not checked", and no button
  await t.db.prepare("INSERT INTO vendor_risk (domain, name, checked_at) VALUES ('quiet.example', 'quiet.example', ?)").bind(t.clock.iso()).run();
  const quiet = await (await get(t, '/doomsday/quiet.example')).text();
  assert.match(quiet, />Healthy<[\s\S]*Layoff notices, company filings, funding filings and top departures<\/td><td>nothing on record/);
  assert.doesNotMatch(quiet, /We have not checked|Check it now/);
  // a sign with no record is not "sourced"
  await stored(t, 'slack.com', 1, { url: false });
  assert.match(await (await get(t, '/doomsday/slack.com')).text(), /content="noindex, follow"/);
  // the sitemap lists the indexable ones only
  const sm = await (await get(t, '/doomsday/sitemap.xml')).text();
  assert.match(sm, /doomsday\/stripe\.com/);
  assert.match(sm, /doomsday\/dropbox\.com/);
  assert.doesNotMatch(sm, /tiny-vendor|twilio|slack/);
  // a subdomain or a URL-ish address redirects to the one page
  const sub = await get(t, '/doomsday/API.Stripe.com');
  assert.equal(sub.status, 301);
  assert.equal(sub.headers.get('location'), '/doomsday/stripe.com');
});

test('doomsday: an API of the company in our graveyard is listed with its notice', async () => {
  const t = await makeTestCtx();
  const api = t.ctx.registry.apis.find((a) => a.status === 'ended' && (a.hosts || []).length && a.source?.url);
  const domain = resolveCompany(api.hosts[0]).domain;
  await stored(t, domain, 0);
  const html = await (await get(t, `/doomsday/${domain}`)).text();
  assert.match(html, /that are ending or ended/);
  assert.match(html, new RegExp(`href="https://watch\\.scriptsold\\.com/graveyard/${api.id}/"`));
  assert.ok(html.includes(api.name.replace(/&/g, '&amp;')), api.name);
});

test('doomsday: a GET never spends; the box spends only when no answer is stored; caps per network and per day give 429', async () => {
  const t = await makeTestCtx({ env: { ...KEY, DOOMSDAY_IP_DAILY: '2', DOOMSDAY_DAILY_MAX: '3' } });
  const calls = stubFoxapis(t, { 'notion.so': 2 });
  await stored(t, 'dropbox.com', 1);
  // GET of a company nobody checked: an offer, no lookup
  const g = await get(t, '/doomsday/notion.so');
  assert.equal(g.status, 200);
  assert.match(await g.text(), /We have not checked Notion yet[\s\S]*Check it now/);
  assert.equal(calls.length, 0);
  // the box with a stored company: straight to the page, free
  const c = await post(t, '/doomsday/check', 'q=Dropbox');
  assert.equal(c.status, 303);
  assert.equal(c.headers.get('location'), '/doomsday/dropbox.com');
  assert.equal(calls.length, 0);
  // the box with a new company: one lookup, then the page
  const n = await post(t, '/doomsday/check', 'q=notion.so');
  assert.equal(n.status, 303);
  assert.equal(n.headers.get('location'), '/doomsday/notion.so?checked=1');
  assert.deepEqual(calls, ['notion.so']);
  assert.match(await (await get(t, '/doomsday/notion.so')).text(), /At risk[\s\S]*2 warning signs/);
  assert.equal(t.db.rows("SELECT source FROM vendor_risk_calls")[0].source, 'doomsday');
  // the same company again costs nothing
  assert.equal((await post(t, '/doomsday/notion.so')).status, 303);
  assert.equal(calls.length, 1);
  // a second new one from this network, then the cap
  assert.equal((await post(t, '/doomsday/check', 'q=linear.app')).status, 303);
  const capped = await post(t, '/doomsday/check', 'q=figma.com');
  assert.equal(capped.status, 429);
  assert.match(await capped.text(), /2 new checks from your network today/);
  assert.equal(calls.length, 2);
  // stored answers still answer under the cap
  assert.equal((await post(t, '/doomsday/check', 'q=dropbox.com')).status, 303);
  // another network: one more, then the day's budget for everyone is spent
  assert.equal((await post(t, '/doomsday/check', 'q=figma.com', '198.51.100.4')).status, 303);
  const day = await post(t, '/doomsday/check', 'q=miro.com', '198.51.100.5');
  assert.equal(day.status, 429);
  assert.match(await day.text(), /free new checks are used up/);
  assert.equal(calls.length, 3);
  // no address of a network is stored: only a keyed hash per day
  for (const r of t.db.rows('SELECT who FROM scan_quota')) assert.match(r.who, /^[0-9a-f]{64}$/);
  // the doomsday lookups do not eat the watched projects' weekly budget
  assert.deepEqual(doomsdayLimits({}), { perIpDaily: 5, daily: 30 });
});

test('doomsday: without the lookup key the page says new checks are paused, and nothing is counted', async () => {
  const t = await makeTestCtx();
  const r = await post(t, '/doomsday/check', 'q=figma.com');
  assert.equal(r.status, 503);
  assert.match(await r.text(), /New checks are paused right now/);
  assert.equal(t.db.rows('SELECT * FROM scan_quota').length, 0);
});

test('doomsday: "Watch this company" keeps the intent through sign-up and becomes a watched company', async () => {
  const t = await makeTestCtx();
  const signin = (body) => handle(t.ctx, new Request(`${SITE}/projects/api/signin`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body) }));
  assert.equal((await signin({ email: 'founder@example.com', next: 'company:stripe.com' })).status, 202);
  await t.flush();
  const text = t.ses.last().body.Content.Simple.Body.Text.Data;
  const token = (/https:\/\/scriptsold\.com\/projects\/\?watch_company=stripe\.com#confirm=(\d+\.[A-Za-z0-9_-]{43})/.exec(text) || [])[1];
  assert.ok(token, 'the emailed link carries the company');
  const c = await handle(t.ctx, new Request(`${SITE}/projects/api/confirm`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ token }) }));
  const cookie = c.headers.get('set-cookie').split(';')[0];
  const add = await handle(t.ctx, new Request(`${SITE}/projects/api/projects`, { method: 'POST', headers: { origin: SITE, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'vendor', target: 'https://www.stripe.com/', watch: true }) }));
  assert.equal(add.status, 201);
  const p = (await add.json()).project;
  assert.deepEqual([p.kind, p.name, p.watched], ['vendor', 'stripe.com', true]);
  const row = t.db.rows('SELECT result_json FROM projects')[0];
  assert.deepEqual(vendorsOfResult(JSON.parse(row.result_json)).map((v) => [v.domain, v.via]), [['stripe.com', 'a company you watch']]);
  // a junk next is ignored
  assert.equal((await signin({ email: 'x@example.com', next: 'company:https://evil.example/x' })).status, 202);
  await t.flush();
  assert.doesNotMatch(t.ses.last().body.Content.Simple.Body.Text.Data, /watch_company|evil/);
  // checkProject never fetches for a company
  const r = await checkProject(t.ctx, { kind: 'vendor', target: 'figma.com', inputs_json: '{}' }, null);
  assert.equal(r.result.items[0].key, 'vendor:figma.com');
});

test('doomsday-refresh: the well-known vendors in turn, the stalest first, inside its own weekly budget', async () => {
  const t = await makeTestCtx({ env: { ...KEY, DOOMSDAY_WEEKLY_MAX: '2' } });
  const calls = stubFoxapis(t);
  assert.equal(await nextDomain(t.ctx), WELL_KNOWN_LIST[0]);
  const row = { next_due_at: '2000-01-01T00:00:00.000Z', state_json: '{}' };
  assert.equal(await doomsdayJob.due(t.ctx, row), true);
  await doomsdayJob.run(t.ctx, row);
  await doomsdayJob.run(t.ctx, row);
  assert.deepEqual(calls, WELL_KNOWN_LIST.slice(0, 2));
  assert.deepEqual(await doomsdayJob.run(t.ctx, row), { state: {}, budget: 'spent' });
  assert.equal(calls.length, 2);
  const off = await makeTestCtx();
  assert.equal(await doomsdayJob.due(off.ctx, row), false, 'no key: not due');
});

test('doomsday: a share card exists for every meter state the page can name', () => {
  for (const [tier, n] of CARDS) assert.ok(existsSync(new URL(`../public/doomsday/og/${tier}-${n}.png`, import.meta.url)), `${tier}-${n}`);
});

test('Product Hunt welcome line: only with ?ref=producthunt or a producthunt.com referrer, and never cached', async () => {
  const t = await makeTestCtx({ env: KEY });
  const get = (path, headers = {}) => handle(t.ctx, new Request(`${SITE}${path}`, { headers }));
  for (const [path, headers] of [['/doomsday?ref=producthunt', {}], ['/doomsday', { referer: 'https://www.producthunt.com/posts/doomsday-check' }], ['/doomsday/stripe.com?ref=ProductHunt', {}]]) {
    const r = await get(path, headers);
    assert.equal(r.status, 200, path);
    assert.match(await r.text(), /class="ph"[^>]*>Hello, Product Hunt\./, path);
    assert.equal(r.headers.get('cache-control'), 'no-store', path);
  }
  for (const [path, headers] of [['/doomsday', {}], ['/doomsday?ref=hn', {}], ['/doomsday', { referer: 'https://producthunt.com.evil.example/x' }], ['/doomsday', { referer: 'https://notproducthunt.com/' }]]) {
    const r = await get(path, headers);
    assert.doesNotMatch(await r.text(), /Hello, Product Hunt/, `${path} ${headers.referer || ''}`);
  }
  assert.equal((await get('/doomsday')).headers.get('cache-control'), 'public, max-age=300');
});

test('row 6131: the box keeps only short ref and utm_* tags on its way to the result page', () => {
  const t = carryTags(new Request('https://scriptsold.com/doomsday/check?ref=producthunt&utm_source=cc&utm_medium=a%20b&q=stripe&evil=1'));
  assert.equal(t.toString(), 'ref=producthunt&utm_source=cc');
  assert.equal(carryTags(new Request('https://scriptsold.com/doomsday/check')).toString(), '');
});

// Row 6146 (v1.1): the film named outright, "12.18.26 is doomsday", countdowns to every known end date, dossier wording.
test('doomsday v1.1: countdowns in days and hours, the nearest end date ahead, nothing for a date passed', () => {
  const now = Date.parse('2026-12-21T03:00:00Z');
  assert.equal(untilText('2026-12-22', now), '0 days, 21 hours');
  assert.equal(untilText('2027-03-31', now), '99 days, 21 hours');
  assert.equal(untilText('2026-12-01', now), null);
  const g = [{ name: 'Old', status: 'ended', date: '2025-01-01' }, { name: 'Late', status: 'scheduled', date: '2028-01-01' }, { name: 'Soon', status: 'scheduled', date: '2027-02-01' }, { name: 'Past', status: 'scheduled', date: '2026-12-01' }];
  assert.equal(nextDoom(g, '2026-12-21').name, 'Soon');
  assert.equal(nextDoom([g[0]], '2026-12-21'), null);
});

test('doomsday v1.1: the landing page names the film, runs the device and lists the dates already set; a dossier says when or "no date yet"', async () => {
  const t = await makeTestCtx();
  await stored(t, 'dropbox.com', 3);
  const html = await (await get(t, '/doomsday')).text();
  assert.match(html, /Avengers: Doomsday is in theaters\. Your stack's doomsday comes with less warning\./);
  assert.match(html, /12\.18\.26 is doomsday\. When is your API's\?/);
  assert.match(html, /Not affiliated with Marvel or Disney\./);
  assert.match(html, /<script src="\/doomsday\/countdown\.js" defer><\/script>/);
  assert.match(html, /Every hero needs an exit/);
  assert.doesNotMatch(html, /Iron Man|Captain America|Thor|Doctor Doom|Marvel Studios/);
  const drop = await (await get(t, '/doomsday/dropbox.com')).text();
  assert.match(drop, /Threat dossier/);
  assert.match(drop, /Threat level: At risk/);
  assert.match(drop, /<h2>Evidence<\/h2>/);
  assert.match(drop, /When: (No date yet\. The signs are already here\.|.* ends \d{4}-\d\d-\d\d, in <span class="cd" data-end="\d{4}-\d\d-\d\dT00:00:00Z"|.* already ended on )/);
  assert.ok(existsSync('public/doomsday/countdown.js'));
});
