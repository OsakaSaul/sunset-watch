// Row 5930: site-owner mode (weekly site re-scan, abandoned plugins, the replacement in each change) and the vendor-death
// early warning on watched projects. FoxAPIs and the plugin directory are stubbed: no test reaches another site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTick } from '../src/jobs/tick.js';
import { vendorRiskJob, movedToAtRisk } from '../src/jobs/vendor-risk.js';
import { projectDigestJob } from '../src/jobs/projects.js';
import { vendorsOfResult, riseOf, VENDOR_API, tierOf, healthOf, replacementFor, fleetVendors } from '../src/lib/vendor-risk.js';
import { diffItems, projectLimits } from '../src/lib/project-check.js';
import { changeLine } from '../src/emails/project.js';
import { judgePlugin } from '../src/api/site-scan.js';
import { makeTestCtx, addSubscriber } from './helpers/ctx.js';

const KEY = { FOXAPIS_INTERNAL_KEY: 'internal-test-key' };
const result = (pkgs) => JSON.stringify({ checked_at: '2026-12-01T00:00:00.000Z', items: pkgs.map(([eco, name]) => ({ key: `pkg:${eco}:${name}@1.0.0`, kind: 'package', eco, name, version: '1.0.0', status: 'ok' })), notes: [] });

async function watchedProject(t, email, pkgs, name = 'package.json') {
  const sid = await addSubscriber(t, email);
  const iso = t.clock.iso();
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, watched, created_at, updated_at) VALUES (?, 'manifest', ?, '', '{}', ?, ?, 1, ?, ?)").bind(sid, name, result(pkgs), iso, iso, iso).run();
  return sid;
}

// FoxAPIs vendor_risk answers from state.signs (per domain); calls are counted.
function stubFoxapis(t, state) {
  const ses = t.ctx.fetch;
  state.calls = [];
  t.ctx.fetch = async (url, init) => {
    if (String(url) === VENDOR_API) {
      const body = JSON.parse(init.body);
      state.calls.push({ body, auth: init.headers.authorization });
      const signs = state.signs[body.domain] ?? 0;
      const signals = Array.from({ length: signs }, (_, i) => ({ type: i ? 'executive_departure' : 'layoffs', date: `2026-12-1${i}`, source_url: `https://records.example/${body.domain}/${i}`, sentence: `Record ${i} about ${body.domain}.` }));
      return new Response(JSON.stringify({ summary: `Shows ${signs} of 5 warning signs (4 of 5 could be checked).`, warning_signs: signs, checks_run: 4, signals, credits_charged: 10 }), { status: 200, headers: { 'x-credits-charged': '10' } });
    }
    // Row 6047: the domain registration record.
    if (String(url).startsWith('https://rdap.org/domain/')) { state.rdap = (state.rdap || 0) + 1; return new Response(JSON.stringify({ events: [{ eventAction: 'expiration', eventDate: `${(state.expires || {})[decodeURIComponent(String(url).split('/').pop())] || '2030-01-01'}T00:00:00Z` }] }), { status: 200 }); }
    if (/registry\.npmjs\.org|endoflife\.date|pypi\.org/.test(String(url))) return new Response('{}', { status: 404 });
    return ses(url, init);
  };
}

test('vendor-risk: the vendors of a project come from official SDK packages, at most 5, npm and PyPI names normalised', () => {
  const r = JSON.parse(result([['npm', 'stripe'], ['npm', 'left-pad'], ['pypi', 'Slack_SDK'], ['npm', '@sendgrid/mail'], ['npm', 'stripe']]));
  assert.deepEqual(vendorsOfResult(r).map((v) => [v.domain, v.via]), [['sendgrid.com', 'package @sendgrid/mail'], ['slack.com', 'package Slack_SDK'], ['stripe.com', 'package stripe']]);
  const reg = { apis: [{ id: 'old', name: 'Old', hosts: ['api.old.example'] }, { id: 'soon', name: 'Soon Graph', hosts: ['graph.soon.example'] }] };
  const withApis = { items: [{ key: 'api:old', kind: 'api', status: 'ended' }, { key: 'api:soon', kind: 'api', status: 'scheduled' }] };
  assert.deepEqual(vendorsOfResult(withApis, 5, reg).map((v) => [v.domain, v.via]), [['soon.example', 'the Soon Graph API']], 'an ended API is skipped');
  const many = JSON.parse(result(['stripe', 'twilio', 'algoliasearch', 'airtable', 'resend', 'pusher', 'square'].map((n) => ['npm', n])));
  assert.equal(vendorsOfResult(many, 5).length, 5);
});

test('vendor-risk (row 6047): one lookup per vendor a week; an email only when a vendor MOVES into at risk, once per owner', async () => {
  const t = await makeTestCtx({ env: KEY });
  const state = { signs: { 'stripe.com': 0 } };
  stubFoxapis(t, state);
  await watchedProject(t, 'a@example.com', [['npm', 'stripe']]);
  await watchedProject(t, 'b@example.com', [['npm', 'stripe'], ['npm', 'express']], 'shop/package.json');
  assert.equal(await vendorRiskJob.due(t.ctx), true);
  await vendorRiskJob.run(t.ctx);
  assert.equal(state.calls.length, 1, 'one lookup for the vendor, whatever the number of projects (the 7-day cache)');
  assert.equal(state.calls[0].auth, 'Bearer internal-test-key');
  assert.deepEqual(state.calls[0].body, { domain: 'stripe.com' });
  assert.deepEqual(t.db.rows('SELECT tier, domain_expires FROM vendor_risk'), [{ tier: 'healthy', domain_expires: '2030-01-01' }]);
  assert.equal(await vendorRiskJob.due(t.ctx), false, 'not again inside the week');
  // a week later, 1 sign: watch, no email
  state.signs['stripe.com'] = 1;
  t.clock.days(8);
  await vendorRiskJob.run(t.ctx);
  assert.equal(t.db.rows("SELECT id FROM outbox WHERE kind = 'vendor_at_risk'").length, 0, 'watch is never emailed');
  // a week later, 2 signs: at risk, one email to each of the two owners
  state.signs['stripe.com'] = 2;
  t.clock.days(8);
  await vendorRiskJob.run(t.ctx);
  assert.equal(t.db.rows("SELECT id FROM outbox WHERE kind = 'vendor_at_risk'").length, 2);
  assert.equal(t.db.rows('SELECT id FROM project_changes').length, 0, 'no longer goes into the weekly digest');
  assert.deepEqual(t.db.rows('SELECT domain, http, credits, source FROM vendor_risk_calls').map((r) => r.credits), [10, 10, 10]);
  const sent = t.ses.requests.length;
  for (let i = 0; i < 10; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  const mail = t.ses.requests.slice(sent).map((m) => m.body.Content.Simple);
  assert.equal(mail.length, 2, 'one email to each of the two people');
  assert.equal(mail[0].Subject.Data, 'Scriptsold: Stripe now shows several warning signs');
  const text = mail[0].Body.Text.Data;
  assert.match(text, /Stripe \(stripe\.com\), which your project package\.json uses, now shows two or more warning signs/);
  assert.match(text, /These are signals, not an announcement: nothing here says the vendor is closing/);
  assert.match(text, /https:\/\/records\.example\/stripe\.com\/0/);
  assert.match(text, /https:\/\/scriptsold\.com\/projects\/#p-\d+/, 'one link to the project');
  assert.doesNotMatch(text, /\b(SEC|WARN|Form D|8-K)\b/, 'no data-source names');
  // the ticks above also re-checked the test projects (their inputs are empty): put their packages back
  await t.db.prepare('UPDATE projects SET result_json = ?').bind(result([['npm', 'stripe']])).run();
  // still at risk a week later: no second email; back to watch and into at risk again: a new email
  t.clock.days(8);
  assert.equal((await vendorRiskJob.run(t.ctx)).tier, 'at_risk');
  assert.equal(t.db.rows("SELECT id FROM outbox WHERE kind = 'vendor_at_risk'").length, 2, 'staying at risk sends nothing');
  state.signs['stripe.com'] = 1; t.clock.days(8); assert.equal((await vendorRiskJob.run(t.ctx)).tier, 'watch');
  state.signs['stripe.com'] = 3; t.clock.days(8); assert.equal((await vendorRiskJob.run(t.ctx)).tier, 'at_risk');
  assert.equal(t.db.rows("SELECT id FROM outbox WHERE kind = 'vendor_at_risk'").length, 4);
});

test('vendor health (row 6047): tiers, the domain registration sign, the trigger and the replacement', () => {
  const today = '2026-12-20';
  assert.equal(tierOf(null, today), 'unknown');
  assert.equal(tierOf({ warning_signs: null }, today), 'unknown');
  assert.equal(tierOf({ warning_signs: 0, domain_expires: '2027-06-01' }, today), 'healthy');
  assert.equal(tierOf({ warning_signs: 0, domain_expires: '2027-01-10' }, today), 'watch', 'a registration ending within 30 days is a sign');
  assert.equal(tierOf({ warning_signs: 1, domain_expires: '2027-01-10' }, today), 'at_risk');
  assert.equal(tierOf({ warning_signs: 1 }, today), 'watch');
  assert.equal(tierOf({ warning_signs: 2 }, today), 'at_risk');
  assert.equal(movedToAtRisk(null, 'at_risk'), true, 'a first look that is already at risk is a move');
  assert.equal(movedToAtRisk('watch', 'at_risk'), true);
  assert.equal(movedToAtRisk('at_risk', 'at_risk'), false);
  assert.equal(movedToAtRisk('healthy', 'watch'), false);
  const reg = { apis: [{ id: 'old-v1', name: 'Old v1', status: 'ended', hosts: ['api.oldco.com'] }, { id: 'old-v2', name: 'Old v2', status: 'scheduled', hosts: ['v2.oldco.com'] }] };
  const options = { apis: { 'old-v2': [{ name: 'Newco API', url: 'https://newco.example/docs' }] } };
  assert.deepEqual(replacementFor('oldco.com', reg, options), { name: 'Newco API', url: 'https://newco.example/docs', for: 'Old v2' });
  assert.equal(replacementFor('other.com', reg, options), null);
  const row = { warning_signs: 2, checks_run: 4, signals_json: JSON.stringify([{ kind: 'layoff_8k', date: '2026-10-28', url: 'https://records.example/1', text: 'SEC 8-K says' }, { kind: 'funding_gap', date: '2022-03-01', url: 'https://records.example/2' }]), checked_at: '2026-12-19T01:00:00.000Z' };
  const h = healthOf({ domain: 'oldco.com', name: 'OldCo', via: 'package oldco' }, row, { today, replacement: replacementFor('oldco.com', reg, options) });
  assert.equal(h.tier, 'at_risk'); assert.equal(h.label, 'At risk'); assert.equal(h.signs, 2); assert.equal(h.checked_on, '2026-12-19');
  assert.deepEqual(h.signals.map((s) => [s.label, s.date]), [['Layoffs reported in a company filing', '2026-10-28'], ['No new funding filing since', '2022-03-01']]);
  assert.equal(h.line, 'OldCo (oldco.com): at risk, 2 warning signs (Layoffs reported in a company filing 2026-10-28; No new funding filing since 2022-03-01). Signals, not an announcement. Named replacement: Newco API.');
  assert.doesNotMatch(JSON.stringify(h), /SEC|8-K|WARN|Form D/, 'the record sentences (which may name a source) are not shown');
  const healthy = healthOf({ domain: 'fine.com', name: 'Fine' }, { warning_signs: 0, signals_json: '[]', checked_at: '2026-12-19' }, { today, replacement: { name: 'x', url: 'https://x' } });
  assert.equal(healthy.replacement, null, 'no replacement offered for a healthy vendor');
  assert.equal(healthy.line, 'Fine (fine.com): healthy, no warning sign at the last check.');
  const fleet = fleetVendors({ 1: [healthy, h], 2: [{ ...h }] }, [{ id: 1, name: 'web' }, { id: 2, name: 'api' }]);
  assert.deepEqual(fleet.map((v) => [v.domain, v.projects]), [['oldco.com', ['web', 'api']], ['fine.com', ['web']]], 'each vendor once, most at risk first');
});

test('vendor-risk: no key, no watched project or a spent weekly cap means no call', async () => {
  const t = await makeTestCtx();
  const state = { signs: {} };
  stubFoxapis(t, state);
  await watchedProject(t, 'a@example.com', [['npm', 'stripe']]);
  assert.equal(await vendorRiskJob.due(t.ctx), false, 'no FOXAPIS_INTERNAL_KEY');
  const t2 = await makeTestCtx({ env: { ...KEY, VENDOR_RISK_WEEKLY_MAX: '2' } });
  stubFoxapis(t2, state);
  await watchedProject(t2, 'a@example.com', [['npm', 'stripe'], ['npm', 'twilio'], ['npm', 'resend']]);
  await vendorRiskJob.run(t2.ctx);
  await vendorRiskJob.run(t2.ctx);
  assert.equal(await vendorRiskJob.due(t2.ctx), false, 'two calls this week: the cap is reached');
  assert.equal(state.calls.length, 2);
  const t3 = await makeTestCtx({ env: KEY });
  stubFoxapis(t3, state);
  await t3.db.prepare("INSERT INTO subscribers (email, status, created_at) VALUES ('c@example.com', 'confirmed', '2026-12-01')").run();
  assert.equal(await vendorRiskJob.due(t3.ctx), false, 'no watched project');
});

test('vendor-risk: a failed lookup or an unidentified company is never news', () => {
  assert.equal(riseOf(null, { warning_signs: 3, signals: [] }), null);
  assert.equal(riseOf({ warning_signs: null, signals_json: '[]' }, { warning_signs: 3, signals: [] }), null);
  assert.equal(riseOf({ warning_signs: 1, signals_json: '[]' }, { warning_signs: null, signals: [] }), null);
  assert.equal(riseOf({ warning_signs: 2, signals_json: '[]' }, { warning_signs: 1, signals: [] }), null);
  const old = { kind: 'layoffs', date: '2026-01-01', url: 'u1', text: 'old' };
  const nw = { kind: 'acquisition', date: '2026-12-01', url: 'u2', text: 'new' };
  assert.deepEqual(riseOf({ warning_signs: 1, signals_json: JSON.stringify([old]) }, { warning_signs: 2, signals: [nw, old] }).signals, [nw], 'only the new records');
});

test('site-owner mode: watched sites are re-scanned weekly, repositories and dependency files daily', async () => {
  assert.equal(projectLimits({}).siteRecheckHours, 168);
  const t = await makeTestCtx();
  const sid = await addSubscriber(t, 'owner@example.com');
  const iso = t.clock.iso();
  await t.db.prepare("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, result_json, checked_at, watched, created_at, updated_at) VALUES (?, 'site', 'example.com', 'https://example.com/', '{}', '{\"items\":[]}', ?, 1, ?, ?)").bind(sid, iso, iso, iso).run();
  const { projectWatchJob } = await import('../src/jobs/projects.js');
  t.clock.hours(30);
  assert.equal(await projectWatchJob.due(t.ctx), false, 'a site checked 30 hours ago waits');
  t.clock.days(6);
  assert.equal(await projectWatchJob.due(t.ctx), true, 'a week later it is due');
});

test('site-owner mode: a change carries its replacement; a plugin with no update in two years is abandoned', async () => {
  const [c] = diffItems([{ key: 'lib:jquery@1.12.4', kind: 'library', name: 'jQuery', version: '1.12.4', status: 'ok' }], [{ key: 'lib:jquery@1.12.4', kind: 'library', name: 'jQuery', version: '1.12.4', status: 'vulnerable', fix: 'update to 3.5.0' }]);
  assert.equal(changeLine(c), 'jQuery 1.12.4: was fine, now has known vulnerabilities. Replacement: update to 3.5.0.');
  const ctx = { now: () => Date.parse('2026-12-19T00:00:00Z'), fetch: async () => new Response(JSON.stringify({ version: '2.1.0', last_updated: '2023-05-02 3:10pm GMT' }), { status: 200 }) };
  const old = await judgePlugin(ctx, { slug: 'old-slider', version: '2.1.0' });
  assert.equal(old.status, 'deprecated');
  assert.match(old.note, /Abandoned: no update on WordPress\.org since 2023-05-02/);
  ctx.fetch = async () => new Response(JSON.stringify({ version: '2.1.0', last_updated: '2026-10-02 3:10pm GMT' }), { status: 200 });
  assert.equal((await judgePlugin(ctx, { slug: 'fresh', version: '2.1.0' })).status, 'current');
});

test('vendor health (row 6047): the shared page, the PDF, the Fleet report and the owner list all carry it', async () => {
  const { vendorHealthHtml, summary } = await import('../src/api/projects.js');
  const { projectPdf } = await import('../src/lib/project-export.js');
  const { renderFleetPage, fleetPdf } = await import('../src/api/fleet.js');
  const { fleetReport } = await import('../src/lib/fleet.js');
  const row = { warning_signs: 2, checks_run: 4, signals_json: JSON.stringify([{ kind: 'layoff_notice', date: '2026-10-28', url: 'https://records.example/1' }, { kind: 'acquisition', date: '2026-09-01', url: 'https://records.example/2' }]), checked_at: '2026-12-19T00:00:00Z' };
  const v = healthOf({ domain: 'dropbox.com', name: 'Dropbox', via: 'package dropbox' }, row, { today: '2026-12-20', replacement: { name: 'Box API', url: 'https://box.example/docs', for: 'Dropbox v1' } });
  const html = vendorHealthHtml([v]);
  assert.match(html, /<h2 id="vendor-health"[^>]*title="[^"]+">Vendor health<\/h2>/, 'with a tooltip');
  assert.match(html, /title="Two or more warning signs at once\. These are signals, not an announcement/);
  assert.match(html, /At risk<\/span> <strong>Dropbox<\/strong>/);
  assert.match(html, /href="https:\/\/records\.example\/1"/);
  assert.match(html, /Named replacement: <a href="https:\/\/box\.example\/docs"/);
  const p = { id: 1, name: 'web', kind: 'manifest', target: '', inputs_json: '{}', result_json: JSON.stringify({ items: [], notes: [], checked_at: '2026-12-19T00:00:00Z' }), checked_at: '2026-12-19T00:00:00Z' };
  assert.deepEqual(summary(p, { vendors: [v] }).vendors.map((x) => x.tier), ['at_risk']);
  const pdf = Buffer.from(projectPdf(p, JSON.parse(p.result_json), null, [v])).toString('latin1');
  assert.match(pdf, /Vendor health/); assert.match(pdf, /At risk: Dropbox \\\(dropbox\.com\\\)/); assert.match(pdf, /Named replacement: Box API/);
  const report = fleetReport([p], '2026-12-20');
  report.vendors = fleetVendors({ 1: [v] }, [p]);
  const page = await renderFleetPage(report, null, {}).text();
  assert.match(page, /Vendor health<\/h2>/); assert.match(page, /Dropbox<\/strong> \(dropbox\.com\), used by web/);
  const fpdf = Buffer.from(fleetPdf(report, null)).toString('latin1');
  assert.match(fpdf, /At risk: Dropbox \\\(dropbox\.com\\\), used by web/);
  assert.doesNotMatch(html + pdf + page + fpdf, /\b(SEC|WARN|Form D|8-K|FoxAPIs vendor_risk)\b/);
});
