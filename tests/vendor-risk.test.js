// Row 5930: site-owner mode (weekly site re-scan, abandoned plugins, the replacement in each change) and the vendor-death
// early warning on watched projects. FoxAPIs and the plugin directory are stubbed: no test reaches another site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTick } from '../src/jobs/tick.js';
import { vendorRiskJob } from '../src/jobs/vendor-risk.js';
import { projectDigestJob } from '../src/jobs/projects.js';
import { vendorsOfResult, riseOf, VENDOR_API } from '../src/lib/vendor-risk.js';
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

test('vendor-risk: first look is a baseline; a rise warns every watching project once; unchanged sends nothing', async () => {
  const t = await makeTestCtx({ env: KEY });
  const state = { signs: { 'stripe.com': 0 } };
  stubFoxapis(t, state);
  await watchedProject(t, 'a@example.com', [['npm', 'stripe']]);
  await watchedProject(t, 'b@example.com', [['npm', 'stripe'], ['npm', 'express']], 'shop/package.json');
  assert.equal(await vendorRiskJob.due(t.ctx), true);
  await vendorRiskJob.run(t.ctx);
  assert.equal(state.calls.length, 1, 'one lookup for the vendor, whatever the number of projects');
  assert.equal(state.calls[0].auth, 'Bearer internal-test-key');
  assert.deepEqual(state.calls[0].body, { domain: 'stripe.com', company: 'Stripe' });
  assert.equal(t.db.rows('SELECT id FROM project_changes').length, 0, 'the first look sets the baseline only');
  assert.equal(await vendorRiskJob.due(t.ctx), false, 'not again inside the week');
  // a week later, still 0 signs: nothing
  t.clock.days(8);
  await vendorRiskJob.run(t.ctx);
  assert.equal(t.db.rows('SELECT id FROM project_changes').length, 0);
  // a week later, 2 signs: one early warning per watching project
  state.signs['stripe.com'] = 2;
  t.clock.days(8);
  await vendorRiskJob.run(t.ctx);
  const rows = t.db.rows('SELECT subscriber_id, change_json FROM project_changes ORDER BY id');
  assert.equal(rows.length, 2);
  const c = JSON.parse(rows[0].change_json).changes[0];
  assert.deepEqual([c.type, c.what, c.domain, c.from, c.to, c.signals.length], ['early_warning', 'Stripe', 'stripe.com', 0, 2, 2]);
  assert.deepEqual(t.db.rows('SELECT domain, http, credits FROM vendor_risk_calls'), [{ domain: 'stripe.com', http: 200, credits: 10 }, { domain: 'stripe.com', http: 200, credits: 10 }, { domain: 'stripe.com', http: 200, credits: 10 }]);
  // the digest sends it, labelled as signals, with the record links
  const sent = t.ses.requests.length;
  for (let i = 0; i < 10; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  const mail = t.ses.requests.slice(sent).map((m) => m.body.Content.Simple);
  assert.equal(mail.length, 2, 'one email to each of the two people');
  assert.equal(mail[0].Subject.Data, 'Scriptsold early warning: Stripe');
  const text = mail[0].Body.Text.Data;
  assert.match(text, /Early warning, Stripe \(stripe\.com, used through the package stripe\): public records now show 2 of 5 warning signs, up from 0\./);
  assert.match(text, /These are signals, not an announcement/);
  assert.match(text, /https:\/\/records\.example\/stripe\.com\/0/);
  // unchanged after that: no new change, no email
  t.clock.days(8);
  await vendorRiskJob.run(t.ctx);
  assert.equal(t.db.rows('SELECT id FROM project_changes WHERE outbox_id IS NULL').length, 0);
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
