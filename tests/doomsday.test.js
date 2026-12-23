// Row 6064: the Doomsday Check (scriptsold.com/doomsday). FoxAPIs is stubbed: no test reaches another site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { resolveCompany, doomsdayLimits, carryTags, untilText, nextDoom, movedTo, exitHref } from '../src/api/doomsday.js';
import { doomsdayJob, nextDomain } from '../src/jobs/doomsday.js';
import { WELL_KNOWN, WELL_KNOWN_LIST } from '../src/lib/doomsday-domains.js';
import { VENDOR_API, vendorsOfResult } from '../src/lib/vendor-risk.js';
import { checkProject } from '../src/lib/project-check.js';
import { CARDS } from '../scripts/doomsday-og.mjs';
import { makeTestCtx } from './helpers/ctx.js';
import { AUDIT_VERSION } from '../src/lib/site-audit.js';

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
  // row 6207: odd input from the launch rehearsal
  assert.deepEqual(resolveCompany('saul@stripe.com'), { domain: 'stripe.com' });
  assert.equal(resolveCompany('Stirpe').suggest, 'stripe.com');
  assert.match(resolveCompany('Stirpe').error, /Did you mean stripe\.com\?/);
  assert.equal(resolveCompany('a'.repeat(300)).error, 'Type one company name or its website, for example stripe.com.');
  assert.ok(resolveCompany('\u{1F98A}').error.includes('Type one company'));
  assert.deepEqual(resolveCompany('stripe. com'), { domain: 'stripe.com' });
  assert.equal(WELL_KNOWN.size, 500);
  assert.equal(new Set(WELL_KNOWN_LIST).size, 500);
});

test('doomsday: the landing page has the one box, tooltips, no data-source names and no prices', async () => {
  const t = await makeTestCtx();
  const r = await get(t, '/doomsday');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<h1>Avengers: Doomsday is in theaters; your stack is in trouble\.<\/h1>/);
  assert.match(html, /\(Most of\) what the check does/);
  assert.doesNotMatch(html, /look in (these )?four places/);
  // Row 6151: our fox-crew art: the clock over the city behind the hero (darkened), the villain panel; no placeholders.
  assert.match(html, /class="hero clock"/);
  assert.match(html, /url\(\/doomsday\/art\/bg-wide\.webp\)/); // row 6168: full-page background
  assert.match(html, /<img src="\/doomsday\/art\/villain\.jpg"[^>]*alt="[^"]+"/);
  assert.doesNotMatch(html, /art-ph|Picture to come/);
  for (const f of ['clock', 'villain', 'exit-plan']) assert.ok(existsSync(new URL(`../public/doomsday/art/${f}.jpg`, import.meta.url)), f);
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
  assert.match(html, /<h2 class="ark">We are the flood, but we are also the ark<\/h2>\n<section class="card plan">/);
  assert.match(html, /href="https:\/\/scriptsold\.com\/projects\/\?watch_company=stripe\.com"[^>]*>Watch Stripe</);
  // Row 6177: Watch works in place (watch.js); without scripts the link opens Projects in a new tab, never this one.
  assert.match(html, /watch_company=stripe\.com" target="_blank" rel="noopener" data-watch="stripe\.com" data-name="Stripe"/);
  assert.match(html, /<div id="watch-box"[^>]*hidden><\/div>/);
  assert.match(html, /<script type="module" src="\/doomsday\/watch\.js"><\/script>/);
  assert.match(html, /href="https:\/\/scriptsold\.com\/scan\/"[^>]*>Check the APIs your code calls</);
  assert.match(html, /content="index, follow"/, 'well known, with a sourced sign');
  assert.doesNotMatch(html, /Check it now/, 'a fresh answer needs no button');
  const drop = await (await get(t, '/doomsday/dropbox.com')).text();
  assert.match(drop, /At risk/);
  assert.match(drop, /og\/at_risk-3\.png/);
  const tiny = await get(t, '/doomsday/tiny-vendor.example');
  assert.equal(tiny.headers.get('x-robots-tag'), 'noindex, follow', 'not on the well-known list');
  assert.match(await (await get(t, '/doomsday/twilio.com')).text(), /content="noindex, follow"[\s\S]*Healthy[\s\S]*0 warning signs[\s\S]*Nothing\. We checked the places below/, 'no sign: thin, not indexed');
  // checked, but no record at all: said so, not "not checked", and no button
  await t.db.prepare("INSERT INTO vendor_risk (domain, name, checked_at) VALUES ('quiet.example', 'quiet.example', ?)").bind(t.clock.iso()).run();
  const quiet = await (await get(t, '/doomsday/quiet.example')).text();
  assert.match(quiet, />Healthy<[\s\S]*Layoff notices, company filings, funding filings and top departures<\/td><td>no company records found for this website/);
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
  assert.match(html, new RegExp(`href="https://watch\\.scriptsold\\.com/(graveyard|service)/${api.id}/"`));
  assert.ok(html.includes(api.name.replace(/&/g, '&amp;')), api.name);
});

// Row 6308: a graveyard page exists only for an API with a recorded replacement; the others link their /service/ page, never a 404.
test('doomsday: "How to move off it" links a page that exists', () => {
  assert.equal(exitHref({ id: 'x-v11-search', options: [] }, null), 'https://watch.scriptsold.com/service/x-v11-search/');
  assert.equal(exitHref({ id: 'bing-search', options: [{ name: 'x' }] }, null), 'https://watch.scriptsold.com/graveyard/bing-search/');
  assert.equal(exitHref({ id: 'bing-search', options: [{ name: 'x' }] }, new Set()), 'https://watch.scriptsold.com/service/bing-search/');
  assert.equal(exitHref({ id: 'pinterest-v3-v4', options: [] }, new Set(['pinterest-v3-v4'])), 'https://watch.scriptsold.com/graveyard/pinterest-v3-v4/');
});

// Row 6308: one plain page says where the signs come from, how often they are read again and what the check cannot see.
test('doomsday: How we check is one plain page, linked from every result, with the code\'s own numbers', async () => {
  const t = await makeTestCtx();
  const r = await get(t, '/doomsday/how-we-check');
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.match(h, /<h1>How we check<\/h1>/);
  assert.match(h, /What it cannot see/);
  assert.match(h, /again after 24 hours/);
  assert.match(h, /once every 7 days/);
  assert.match(h, /index, follow/);
  assert.doesNotMatch(h, /FoxAPIs|foxapis|Bright Data|EDGAR|WARNTracker/i);
  await stored(t, 'dropbox.com', 1);
  const res = await (await get(t, '/doomsday/dropbox.com')).text();
  assert.match(res, /href="\/doomsday\/how-we-check"/);
  // Row 6308: the $19 pack is named near the top of a result, with the sample
  assert.match(res, /class="packline"[^]*\$19 one-off[^]*exit-plan#company-sample/);
  assert.ok(res.indexOf('class="packline"') < res.indexOf('What we checked'));
  assert.match(await (await get(t, '/doomsday/sitemap.xml')).text(), /doomsday\/how-we-check/);
});

// Row 6151: a typed company is checked live. The box only resolves and redirects (free); the result page shows the progress
// list and its script runs the parts. Only the records part spends, inside the caps; over a cap it is queued, never "Not checked".
const part = (t, domain, name, ip = '203.0.113.7', origin = SITE) => handle(t.ctx, new Request(`${SITE}/doomsday/${domain}/part/${name}`, { method: 'POST', headers: { 'cf-connecting-ip': ip, origin } }));
test('doomsday: a GET never spends; the box never spends; the records part spends inside the caps and queues past them', async () => {
  const t = await makeTestCtx({ env: { ...KEY, DOOMSDAY_IP_DAILY: '2', DOOMSDAY_DAILY_MAX: '3' } });
  const calls = stubFoxapis(t, { 'notion.so': 2 });
  await stored(t, 'dropbox.com', 1);
  // GET of a company nobody checked: the live progress list, no lookup, never "Not checked" or "looks fine"
  const g = await (await get(t, '/doomsday/notion.so')).text();
  // Row 6308: the server sends no loading state (a crawler or a visitor without scripts saw "checking…" forever); it says
  // what is true now, and live.js switches to the running words (kept in data-running) when it starts the parts.
  assert.match(g, /id="live-kicker" data-running="Checking Notion now"[^>]*>Not fully checked yet: Notion<[\s\S]*data-part="records" data-state="todo"[\s\S]*not read yet/);
  assert.doesNotMatch(g.replace(/data-running="[^"]*"/g, ''), /checking…|reading…|Checking Notion now|updates by itself/);
  assert.match(g, /href="\/doomsday\/how-we-check"/);
  assert.match(g, /data-part="apis" data-state="done"/);
  assert.match(g, /<script type="module" src="\/doomsday\/live\.js"><\/script>/);
  assert.doesNotMatch(g, /Not checked|No answer yet|looks fine/);
  assert.equal(calls.length, 0);
  // the box: straight to the page, whatever is stored, and free
  for (const q of ['Dropbox', 'notion.so']) {
    const c = await post(t, '/doomsday/check', `q=${q}`);
    assert.equal(c.status, 303);
    assert.equal(c.headers.get('location'), `/doomsday/${q === 'Dropbox' ? 'dropbox.com' : 'notion.so'}`);
  }
  assert.equal(calls.length, 0);
  // the records part: one lookup, then the verdict
  const r1 = await (await part(t, 'notion.so', 'records')).json();
  assert.equal(r1.state, 'done');
  assert.match(r1.line, /2 records found/);
  assert.deepEqual(calls, ['notion.so']);
  const done = await (await get(t, '/doomsday/notion.so')).text();
  assert.match(done, /At risk[\s\S]*2 warning signs/);
  assert.doesNotMatch(done, /Checking Notion now/);
  assert.equal(t.db.rows('SELECT source FROM vendor_risk_calls')[0].source, 'doomsday');
  // the same company again costs nothing
  assert.equal((await (await part(t, 'notion.so', 'records')).json()).state, 'done');
  assert.equal(calls.length, 1);
  // a second new one from this network, then the per-network cap: queued, with when
  assert.equal((await (await part(t, 'linear.app', 'records')).json()).state, 'done');
  const capped = await (await part(t, 'figma.com', 'records')).json();
  assert.equal(capped.state, 'queued');
  assert.match(capped.line, /queued for our next records run, every 10 minutes/);
  assert.equal(calls.length, 2);
  assert.equal(t.db.rows("SELECT error FROM vendor_risk WHERE domain = 'figma.com'")[0].error, 'queued');
  const fig = await (await get(t, '/doomsday/figma.com')).text();
  assert.match(fig, /queued for our next records run/);
  assert.doesNotMatch(fig, /Not checked/);
  // another network: one more, then the day's budget for everyone is spent
  assert.equal((await (await part(t, 'miro.com', 'records', '198.51.100.4')).json()).state, 'done');
  assert.equal((await (await part(t, 'canva.com', 'records', '198.51.100.5')).json()).state, 'queued');
  assert.equal(calls.length, 3);
  // only our own pages may start a part; only POST
  assert.equal((await part(t, 'asana.com', 'records', '198.51.100.6', 'https://evil.example')).status, 403);
  assert.equal((await get(t, '/doomsday/asana.com/part/records')).status, 405);
  assert.equal(calls.length, 3);
  // no address of a network is stored: only a keyed hash per day
  for (const r of t.db.rows('SELECT who FROM scan_quota')) assert.match(r.who, /^[0-9a-f]{64}$/);
  assert.deepEqual(doomsdayLimits({}), { perIpDaily: 5, daily: 150, dailyCredits: 1000 });
});

// Row 6218: 150 page lookups a day, but they also stop once the day's FoxAPIs credits reach DOOMSDAY_DAILY_CREDITS (about $1).
test('doomsday: the page stops at the daily credit budget before the lookup count', async () => {
  const t = await makeTestCtx({ env: { ...KEY, DOOMSDAY_IP_DAILY: '50', DOOMSDAY_DAILY_MAX: '150', DOOMSDAY_DAILY_CREDITS: '20' } });
  const calls = stubFoxapis(t);
  assert.equal((await (await part(t, 'notion.so', 'records')).json()).state, 'done');
  assert.equal((await (await part(t, 'linear.app', 'records')).json()).state, 'done');
  assert.equal((await (await part(t, 'figma.com', 'records')).json()).state, 'queued');   // 20 credits spent: no third call
  assert.equal(calls.length, 2);
});

test('doomsday: without the lookup key the records part is queued, and nothing is counted', async () => {
  const t = await makeTestCtx();
  assert.equal((await post(t, '/doomsday/check', 'q=figma.com')).status, 303);
  const r = await (await part(t, 'figma.com', 'records')).json();
  assert.equal(r.state, 'queued');
  assert.equal(t.db.rows('SELECT * FROM scan_quota').length, 0);
  // after the live check ran (?tried=1) the page shows one verdict and says the records are queued
  const html = await (await get(t, '/doomsday/figma.com?tried=1')).text();
  assert.doesNotMatch(html, /Checking figma\.com now|Not checked/);
  assert.match(html, /records part is queued/);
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
  // Row 6177: the dashboard shows the company's Doomsday verdict (the same as its page), from stored data
  const me = await (await handle(t.ctx, new Request(`${SITE}/projects/api/me`, { headers: { cookie } }))).json();
  const dm = me.projects.find((x) => x.kind === 'vendor').doom;
  assert.ok(dm && ['healthy', 'watch', 'at_risk', 'unknown'].includes(dm.tier) && typeof dm.label === 'string' && Array.isArray(dm.findings), JSON.stringify(dm));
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

test('doomsday v1.1: the landing page names the film, runs the device and lists the dates already set; a dossier says when or a calm no-date line', async () => {
  const t = await makeTestCtx();
  await stored(t, 'dropbox.com', 3);
  const html = await (await get(t, '/doomsday')).text();
  assert.match(html, /bg-wide\.avif/); // row 6168: the film is named in the headline now; the art is the page background
  assert.match(html, /12\.18\.26 is doomsday\. When is your API's\?/);
  assert.match(html, /Not affiliated with Marvel or Disney\./);
  assert.match(html, /<script src="\/doomsday\/countdown\.js" defer><\/script>/);
  assert.match(html, /Every hero needs an exit/);
  assert.doesNotMatch(html, /Iron Man|Captain America|Thor|Doctor Doom|Marvel Studios/);
  const drop = await (await get(t, '/doomsday/dropbox.com')).text();
  assert.match(drop, /Threat dossier/);
  assert.match(drop, /Threat level: At risk/);
  assert.match(drop, /<h2>Evidence<\/h2>/);
  assert.doesNotMatch(drop, /The signs are already here/); // row 6212
  assert.match(drop, /(No end date announced\. Know your way out\.|Nothing ending\. Worth keeping an eye on\.|When: .* ends \d{4}-\d\d-\d\d, in <span class="cd" data-end="\d{4}-\d\d-\d\dT00:00:00Z"|.* already ended on )/);
  assert.doesNotMatch(drop, /already ended on 20(0\d|1\d|2[0-4])-/); // row 6205: an end more than 365 days ago never sits in the When line
  assert.ok(existsSync('public/doomsday/countdown.js'));
});

// Row 6151: queued lookups first, then the example companies until each part is answered; one honest verdict always.
test('doomsday-refresh (row 6151): a queued lookup goes first, then the examples', async () => {
  const t = await makeTestCtx({ env: { ...KEY, DOOMSDAY_WEEKLY_MAX: '10' } });
  const calls = stubFoxapis(t);
  await t.db.prepare("INSERT INTO vendor_risk (domain, name, checked_at, error) VALUES ('small-shop.example', 'small-shop.example', ?, 'queued')").bind(t.clock.iso()).run();
  const row = { next_due_at: '2000-01-01T00:00:00.000Z', state_json: '{}' };
  const r = await doomsdayJob.run(t.ctx, row);
  assert.deepEqual(r.completed, ['small-shop.example', 'stripe.com', 'twilio.com']);
  assert.deepEqual(calls, ['small-shop.example', 'stripe.com', 'twilio.com']);
  assert.equal(t.db.rows("SELECT error FROM vendor_risk WHERE domain = 'small-shop.example'")[0].error, null);
});

test('doomsday (row 6151): a finished check with nothing readable says so, never "Not checked" beside "looks fine"', async () => {
  const t = await makeTestCtx();
  await t.db.prepare("INSERT INTO vendor_risk (domain, name, checked_at, error) VALUES ('ritekit.com', 'ritekit.com', ?, 'company not identified')").bind(t.clock.iso()).run();
  const html = await (await get(t, '/doomsday/ritekit.com')).text();
  assert.match(html, /Threat level: Unknown[\s\S]*Nothing we could read[\s\S]*not a clean bill of health/);
  assert.match(html, /we could not tell which company runs this website/);
  assert.match(html, /We could not read enough about ritekit\.com to say/);
  assert.doesNotMatch(html, /Not checked|No answer yet|looks fine|We have not checked/);
});

test('doomsday (row 6151): Healthy names the places that had nothing readable, in plain words', async () => {
  const t = await makeTestCtx();
  await t.db.prepare("INSERT INTO vendor_risk (domain, name, checked_at, error) VALUES ('small.example', 'small.example', ?, 'company not identified')").bind(t.clock.iso()).run();
  await t.db.prepare("INSERT INTO vendor_sites (domain, name, source, seen_at, discovered_at, discover_status) VALUES ('small.example', 'small.example', 'doomsday', ?, ?, 'ok')").bind(t.clock.iso(), t.clock.iso()).run();
  await t.db.prepare("INSERT INTO vendor_pages (domain, url, kind, found_via, added_at, checked_at, status) VALUES ('small.example', 'https://small.example/pricing', 'pricing', 'home page link', ?, ?, 'baseline')").bind(t.clock.iso(), t.clock.iso()).run();
  const html = await (await get(t, '/doomsday/small.example')).text();
  assert.match(html, /Threat level: Healthy/);
  assert.match(html, /Not readable this time: company records/);
  assert.doesNotMatch(html, /Not readable this time: layoff notices/);
});

test('doomsday (row 6194): the site audit is its own part; a stored one shows neglect signs and the tool stack with GetFoxChat for the chat widget', async () => {
  const t = await makeTestCtx();
  await stored(t, 'stripe.com', 1, { name: 'Stripe' });
  // not read yet: a one-line live card reads it, and the verdict is not held back
  const before = await (await get(t, '/doomsday/stripe.com')).text();
  assert.match(before, /Threat level: Watch/);
  assert.match(before, /id="live-stack" data-domain="stripe\.com"[\s\S]*data-part="stack" data-state="todo"/);
  // the part answers in JSON from our own pages only (a site that does not answer is said plainly)
  t.ctx.fetch = async () => { throw new Error('offline'); };
  const forbidden = await handle(t.ctx, new Request(`${SITE}/doomsday/stripe.com/part/stack`, { method: 'POST', headers: { origin: 'https://evil.example' } }));
  assert.equal(forbidden.status, 403);
  const r = await (await handle(t.ctx, new Request(`${SITE}/doomsday/stripe.com/part/stack`, { method: 'POST', headers: { origin: SITE } }))).json();
  assert.equal(r.state, 'done');
  assert.match(r.line, /^Could not read the site/);
  // a stored audit: neglect signs, tools, switch advice
  const audit = { version: AUDIT_VERSION, domain: 'stripe.com', checked_at: new Date(t.ctx.now()).toISOString(), read: true, unread: [], libraries: [],
    neglect: [{ kind: 'updates', text: 'Its sitemap says the newest page change was 2017-07-24, 9 years ago.', date: '2017-07-24', url: 'https://stripe.com/sitemap.xml', sign: true }],
    tools: [{ id: 'intercom', name: 'Intercom', cat: 'chat', category: 'Chat or support widget', effort: 'S', flags: [], alternatives: [{ name: 'GetFoxChat', url: 'https://getfoxchat.com/compare/vs-intercom', why: 'Price is one factor, but the big one is that nothing near GetFoxChat\'s price point does total customer care.', recommended: true }, { name: 'Crisp', url: 'https://crisp.chat/en/pricing/' }] }] };
  await t.db.prepare('INSERT OR REPLACE INTO doomsday_audit (domain, checked_at, result_json) VALUES (?, ?, ?)').bind('stripe.com', audit.checked_at, JSON.stringify(audit)).run();
  const html = await (await get(t, '/doomsday/stripe.com')).text();
  assert.doesNotMatch(html, /id="live-stack"/);
  assert.match(html, /<h2 id="neglect">Neglect signs: 1 found<\/h2>/);
  assert.match(html, /Its sitemap says the newest page change was 2017-07-24[\s\S]*?neglect sign/);
  assert.match(html, /<h2 id="stack">Tool stack: 1 tool we can see, and what to switch to<\/h2>/);
  assert.match(html, /<a href="https:\/\/getfoxchat\.com\/compare\/vs-intercom"[^>]*title="[^"]+"><b>GetFoxChat<\/b><\/a>/);
  assert.match(html, /Why GetFoxChat:/);
  assert.match(html, /href="https:\/\/scriptsold\.com\/exit-plan#company-sample"[^>]*>See a sample pack<\/a>/);
  assert.match(html, /Threat level: Watch/, 'the meter counts business signs only');
});

test('doomsday (row 6195): its Discord shows with the GroupFinds claim advice when unclaimed, and none when claimed', async () => {
  const t = await makeTestCtx();
  await stored(t, 'stripe.com', 1, { name: 'Stripe' });
  const base = { version: AUDIT_VERSION, domain: 'stripe.com', checked_at: new Date(t.ctx.now()).toISOString(), read: true, unread: [], libraries: [], tools: [],
    neglect: [{ kind: 'apps', icon: 'clock', text: 'Its iPhone app Stripe Express was last updated 2024-11-21, 2 years ago.', date: '2024-11-21', url: 'https://apps.apple.com/us/app/stripe-express/id1560214813', sign: true }] };
  const put = (a) => t.db.prepare('INSERT OR REPLACE INTO doomsday_audit (domain, checked_at, result_json) VALUES (?, ?, ?)').bind('stripe.com', a.checked_at, JSON.stringify(a)).run();
  const community = { invite: 'https://discord.gg/stripe', read: true, name: 'Stripe Developers', guild_id: '839993398554656828', members: 12000, online: 900, listed: true, claimed: false, page: 'https://www.groupfinds.com/discord/stripe', claim_url: 'https://www.groupfinds.com/claim/dd076f8f-b658-4db4-acd0-e186e1193211?intent=claim' };
  await put({ ...base, community });
  let html = await (await get(t, '/doomsday/stripe.com')).text();
  assert.match(html, /Its iPhone app Stripe Express was last updated 2024-11-21/);
  assert.match(html, /<h2 id="community">Community: Stripe Developers on Discord<\/h2>/);
  assert.match(html, /12,000 members, 900 online now\. It is listed on GroupFinds, but nobody has claimed it yet\./);
  assert.match(html, /<p>Add the GroupFinds bot for the analytics Discord does not give you/);
  assert.match(html, /<a class="btn" href="https:\/\/www\.groupfinds\.com\/claim\/dd076f8f-b658-4db4-acd0-e186e1193211\?intent=claim"[^>]*title="[^"]+">Claim it on GroupFinds, free<\/a>/);
  await put({ ...base, community: { ...community, claimed: true, claim_url: null } });
  html = await (await get(t, '/doomsday/stripe.com')).text();
  assert.match(html, /its owner has claimed it/);
  assert.doesNotMatch(html, /Claim it on GroupFinds/);
  await put(base);
  html = await (await get(t, '/doomsday/stripe.com')).text();
  assert.doesNotMatch(html, /id="community"/, 'no Discord link, no section');
});

test('row 6207: a domain that moved for good is checked at its new website; other redirects are not', async () => {
  const fake = (status, location) => ({ fetch: async () => new Response(null, { status, headers: location ? { location } : {} }) });
  assert.equal(await movedTo(fake(308, 'https://neon.com/'), 'neon.tech'), 'neon.com');
  assert.equal(await movedTo(fake(301, 'https://railway.com/'), 'railway.app'), 'railway.com');
  assert.equal(await movedTo(fake(307, 'https://www.framer.com/'), 'framer.com'), null);
  assert.equal(await movedTo(fake(301, 'https://www.example-co.com/'), 'example-co.com'), null);
  assert.equal(await movedTo(fake(200), 'example-co.com'), null);
  assert.equal(await movedTo({ fetch: async () => { throw new Error('dns'); } }, 'nope-zz9.com'), null);
});
