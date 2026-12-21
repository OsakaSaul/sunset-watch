// Row 5919: Scriptsold projects: sign-in on scriptsold.com, saving, the free watch limit, changes, the weekly digest,
// share links and the three exports. The registries are stubbed: no test reaches another site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/worker.js';
import { runTick } from '../src/jobs/tick.js';
import { projectDigestJob } from '../src/jobs/projects.js';
import { diffItems } from '../src/lib/project-check.js';
import { projectRisk, openFindings } from '../src/lib/project-risk.js';
import { changeLine, projectDigestEmail } from '../src/emails/project.js';
import { projectCsv, projectCycloneDx, purlOf } from '../src/lib/project-export.js';
import { textPdf } from '../src/lib/pdf.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';

const SITE = 'https://scriptsold.com';
const EMAIL = 'builder@example.com';

// npm answers: left-pad is deprecated once `deprecate` is set; everything else is current.
function stubRegistries(t, state) {
  const sesFetch = t.ctx.fetch;
  t.ctx.fetch = async (url, init) => {
    const u = String(url);
    const m = /^https:\/\/registry\.npmjs\.org\/([^/]+)\/latest$/.exec(u);
    if (m) {
      const name = decodeURIComponent(m[1]);
      const body = { name, version: name === 'express' ? '5.1.0' : '1.3.0', ...(name === 'left-pad' && state.deprecate ? { deprecated: 'use String.prototype.padStart()' } : {}) };
      return new Response(JSON.stringify(body), { status: 200 });
    }
    if (u.startsWith('https://endoflife.date/api/nodejs.json')) return new Response(JSON.stringify([{ cycle: '22', eol: '2027-04-30', latest: '22.12.0' }, { cycle: '16', eol: '2023-09-11', latest: '16.20.2' }]), { status: 200 });
    if (/registry\.npmjs\.org|endoflife\.date|codeload|githubusercontent/.test(u)) return new Response('{}', { status: 404 });
    return sesFetch(url, init);
  };
}

function siteReq(path, { method = 'POST', body, cookie, origin = SITE } = {}) {
  const h = { 'cf-connecting-ip': '203.0.113.9' };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h['content-type'] = 'application/json';
  return new Request(`${SITE}${path}`, { method, headers: h, body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined });
}
const lastText = (t) => t.ses.last().body.Content.Simple.Body.Text.Data;

async function signUp(t, email = EMAIL) {
  const r = await handle(t.ctx, siteReq('/projects/api/signin', { body: { email } }));
  assert.equal(r.status, 202);
  await t.flush();
  const text = lastText(t);
  assert.match(text, /Confirm your email for Scriptsold/);
  const token = tokenFromText(text, 'https://scriptsold.com/projects/#confirm=');
  assert.ok(token, 'the confirmation link goes back to scriptsold.com/projects/');
  const c = await handle(t.ctx, siteReq('/projects/api/confirm', { body: { token } }));
  assert.equal(c.status, 200);
  const set = c.headers.get('set-cookie');
  assert.match(set, /^__Secure-sp=[A-Za-z0-9_-]{43}; Max-Age=2592000; Path=\/projects; Secure; HttpOnly; SameSite=Lax$/);
  return set.split(';')[0];
}

const manifestBody = { kind: 'manifest', files: ['package.json', '.nvmrc'], packages: [{ eco: 'npm', name: 'left-pad', version: '1.3.0', exact: true }, { eco: 'npm', name: 'express', version: '4.18.2', exact: false }], runtimes: [{ product: 'nodejs', version: '16' }] };

test('projects: sign-up and sign-in on scriptsold.com use links back to /projects/ and a cookie limited to /projects', async () => {
  const t = await makeTestCtx();
  stubRegistries(t, {});
  const cookie = await signUp(t);
  const me = await (await handle(t.ctx, siteReq('/projects/api/me', { method: 'GET', cookie }))).json();
  assert.equal(me.email, EMAIL);
  assert.deepEqual(me.limits, { projects: 25, watched: 1, companies: 3, exit_pack: false, webhook: false });
  assert.equal(me.plan, 'free');
  // A later sign-in: a 15-minute link to scriptsold.com/projects/#signin=
  t.clock.hours(1);
  await handle(t.ctx, siteReq('/projects/api/signin', { body: { email: EMAIL } }));
  await t.flush();
  assert.match(lastText(t), /Your Scriptsold sign-in link/);
  const token = tokenFromText(lastText(t), 'https://scriptsold.com/projects/#signin=');
  const s = await handle(t.ctx, siteReq('/projects/api/session', { body: { token } }));
  assert.equal(s.status, 200);
  // Another site's page cannot use the API.
  assert.equal((await handle(t.ctx, siteReq('/projects/api/projects', { body: manifestBody, cookie, origin: 'https://evil.example' }))).status, 403);
  assert.equal((await handle(t.ctx, siteReq('/projects/api/me', { method: 'GET' }))).status, 401);
});

test('projects: a manifest project keeps names and versions only, is checked at once, and finds the ended runtime', async () => {
  const t = await makeTestCtx();
  stubRegistries(t, {});
  const cookie = await signUp(t);
  const r = await handle(t.ctx, siteReq('/projects/api/projects', { body: manifestBody, cookie }));
  assert.equal(r.status, 201);
  const { project } = await r.json();
  assert.equal(project.name, 'package.json, .nvmrc');
  assert.equal(project.counts.ended, 1);
  assert.equal(project.counts.behind, 1);
  const row = t.db.row('SELECT inputs_json FROM projects');
  assert.deepEqual(Object.keys(JSON.parse(row.inputs_json)).sort(), ['files', 'packages', 'runtimes']);
  // Bad input is refused.
  assert.equal((await handle(t.ctx, siteReq('/projects/api/projects', { body: { kind: 'manifest', files: ['x'], packages: [{ eco: 'npm', name: '<script>', version: '1' }] }, cookie }))).status, 400);
  assert.equal((await handle(t.ctx, siteReq('/projects/api/projects', { body: { kind: 'repo', target: 'not a repo' }, cookie }))).status, 400);
});

test('projects: the free plan watches one project; another account cannot touch it', async () => {
  const t = await makeTestCtx();
  stubRegistries(t, {});
  const cookie = await signUp(t);
  const a = (await (await handle(t.ctx, siteReq('/projects/api/projects', { body: manifestBody, cookie }))).json()).project;
  const b = (await (await handle(t.ctx, siteReq('/projects/api/projects', { body: { ...manifestBody, files: ['requirements.txt'], name: 'second' }, cookie }))).json()).project;
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${a.id}/watch`, { body: { on: true }, cookie }))).status, 200);
  const no = await handle(t.ctx, siteReq(`/projects/api/projects/${b.id}/watch`, { body: { on: true }, cookie }));
  assert.equal(no.status, 403);
  assert.match((await no.json()).error, /Free has 1 watched project/);
  const other = await signUp(t, 'other@example.com');
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${a.id}/watch`, { body: { on: false }, cookie: other }))).status, 404);
  assert.equal((await handle(t.ctx, siteReq(`/projects/api/projects/${a.id}/export.csv`, { method: 'GET', cookie: other }))).status, 404);
});

test('projects: a watched project that changes gets one digest email, then at most one a week', async () => {
  const t = await makeTestCtx();
  const state = { deprecate: false };
  stubRegistries(t, state);
  const cookie = await signUp(t);
  await t.db.prepare("UPDATE subscribers SET plan = 'pro'").run();   // row 6169: daily re-checks are Pro and Team
  const p = (await (await handle(t.ctx, siteReq('/projects/api/projects', { body: manifestBody, cookie }))).json()).project;
  await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/watch`, { body: { on: true }, cookie }));
  await t.flush();
  const sentBefore = t.ses.requests.length;
  // left-pad gets deprecated; the daily re-check finds it.
  state.deprecate = true;
  t.clock.hours(25);
  const ran = [];
  for (let i = 0; i < 12; i += 1) { ran.push(Object.keys(await runTick(t.ctx)).join('+')); t.clock.minutes(5); }
  const changes = t.db.rows('SELECT change_json, outbox_id FROM project_changes');
  assert.equal(changes.length, 1, ran.join(' | '));
  assert.deepEqual(JSON.parse(changes[0].change_json).changes.map((c) => [c.type, c.what, c.to]), [['status', 'left-pad 1.3.0', 'deprecated']]);
  assert.ok(changes[0].outbox_id, 'the digest took it');
  for (let i = 0; i < 4; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  const mail = t.ses.requests.slice(sentBefore).map((m) => m.body);
  assert.equal(mail.length, 1, JSON.stringify(t.db.rows("SELECT kind, status, error_class, error_text, attempts FROM outbox WHERE kind = 'project'")));
  assert.equal(mail[0].Content.Simple.Subject.Data, 'Scriptsold: 1 change in package.json, .nvmrc');
  assert.match(mail[0].Content.Simple.Body.Text.Data, /left-pad 1\.3\.0: was fine, now deprecated \(2026-12-02\)/);
  assert.match(mail[0].Content.Simple.Body.Text.Data, new RegExp(`https://scriptsold\\.com/projects/#p-${p.id}\\b`), 'row 6042: the one link goes to this project');
  // A second change two days later waits: the last project email is younger than 7 days.
  state.deprecate = false;
  t.clock.days(2);
  for (let i = 0; i < 8; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  assert.equal(t.db.rows('SELECT id FROM project_changes WHERE outbox_id IS NULL').length, 1);
  assert.equal(t.ses.requests.length - sentBefore, 1);
  t.clock.days(6);
  const due = await projectDigestJob.due(t.ctx, { state_json: '{}' });
  assert.equal(due, true);
  for (let i = 0; i < 8; i += 1) { await runTick(t.ctx); t.clock.minutes(5); }
  assert.equal(t.ses.requests.length - sentBefore, 2);
});

test('projects: share link is public and noindex, stops at once when turned off; exports from the owner and the link', async () => {
  const t = await makeTestCtx();
  stubRegistries(t, {});
  const cookie = await signUp(t);
  const p = (await (await handle(t.ctx, siteReq('/projects/api/projects', { body: manifestBody, cookie }))).json()).project;
  const on = (await (await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/share`, { body: { on: true }, cookie }))).json()).project;
  assert.match(on.share_url, /^https:\/\/scriptsold\.com\/projects\/share\/[A-Za-z0-9_-]{43}$/);
  const path = new URL(on.share_url).pathname;
  const page = await handle(t.ctx, siteReq(path, { method: 'GET', origin: null }));
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  const html = await page.text();
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /nodejs 16/);
  assert.ok(!html.includes(EMAIL), 'the shared page does not show the owner');
  const csv = await handle(t.ctx, siteReq(`${path}/export.csv`, { method: 'GET', origin: null }));
  assert.match(csv.headers.get('content-disposition'), /attachment; filename="scriptsold-package-json-nvmrc\.csv"/);
  const pdf = new Uint8Array(await (await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/export.pdf`, { method: 'GET', cookie, origin: null }))).arrayBuffer());
  assert.equal(String.fromCharCode(...pdf.slice(0, 8)), '%PDF-1.4');
  const sbom = await (await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/export.cdx.json`, { method: 'GET', cookie, origin: null }))).json();
  assert.equal(sbom.bomFormat, 'CycloneDX');
  assert.equal(sbom.specVersion, '1.5');
  assert.ok(sbom.components.some((c) => c.purl === 'pkg:npm/left-pad@1.3.0'));
  assert.ok(sbom.components.some((c) => c.type === 'platform' && c.name === 'nodejs' && c.version === '16'));
  await handle(t.ctx, siteReq(`/projects/api/projects/${p.id}/share`, { body: { on: false }, cookie }));
  assert.equal((await handle(t.ctx, siteReq(path, { method: 'GET', origin: null }))).status, 404);
});

test('diffItems: new problems, status and date changes, and problems that went away; unknown is never a change', () => {
  const a = [{ key: 'pkg:a', name: 'a', version: '1', status: 'ok' }, { key: 'rt:n', name: 'n', version: '16', status: 'scheduled', date: '2027-01-01' }, { key: 'api:x', name: 'X API', version: '', status: 'scheduled', date: '2027-01-01' }, { key: 'pkg:u', name: 'u', version: '1', status: 'deprecated' }];
  const b = [{ key: 'pkg:a', name: 'a', version: '1', status: 'deprecated' }, { key: 'rt:n', name: 'n', version: '16', status: 'scheduled', date: '2027-03-01' }, { key: 'pkg:u', name: 'u', version: '1', status: 'unknown' }, { key: 'pkg:new', name: 'new', version: '2', status: 'ended' }];
  assert.deepEqual(diffItems(a, b).map((c) => [c.type, c.key]), [['status', 'pkg:a'], ['date', 'rt:n'], ['new', 'pkg:new'], ['gone', 'api:x']]);
  assert.deepEqual(diffItems(a, a), []);
});

test('exports: CSV cells that start like a formula are made safe; purls follow the spec; the PDF has a cross-reference table', () => {
  const csv = projectCsv({ name: '=cmd' }, { checked_at: 'x', items: [{ kind: 'package', name: '@scope/pkg', version: '1', status: 'ok', date: '', note: '+1, "quoted"', url: '' }] });
  assert.match(csv, /^project,type,item/);
  assert.match(csv, /'=cmd,package,'@scope\/pkg,1,ok,,"'\+1, ""quoted"""/);
  assert.equal(purlOf('npm', '@scope/pkg', '1.0.0'), 'pkg:npm/%40scope/pkg@1.0.0');
  assert.equal(purlOf('pypi', 'Django_REST', '3.0'), 'pkg:pypi/django-rest@3.0');
  assert.equal(purlOf('maven', 'org.a:b', '1'), 'pkg:maven/org.a/b@1');
  const bom = projectCycloneDx({ name: 'p', kind: 'repo', target: 'o/r' }, { checked_at: '2026-12-19T00:00:00Z', items: [{ key: 'api:x', kind: 'api', name: 'X API', status: 'ended', url: 'https://x.example/notice' }] }, { uuid: '00000000-0000-4000-8000-000000000000' });
  assert.equal(bom.services[0].name, 'X API');
  const pdf = new TextDecoder('latin1').decode(textPdf({ title: 'T \u2014 x', blocks: Array.from({ length: 120 }, (_, i) => ({ text: `line ${i} (with) \\ chars \u4e00` })) }));
  assert.match(pdf, /\/Count 3 /);
  assert.match(pdf, /xref\n0 \d+\n0000000000 65535 f /);
  assert.ok(pdf.includes('line 7 \\(with\\) \\\\ chars ?'));
  const xref = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.equal(pdf.slice(xref, xref + 4), 'xref');
});

// Row 6042: "Watch this website" when saving, the same free-plan limit as the Watch button; risk score and open findings.
test('projects: watch when saving uses the free-plan watch limit; the summary has a risk score and open findings', async () => {
  const t = await makeTestCtx();
  stubRegistries(t, { deprecate: true });
  const cookie = await signUp(t);
  const r1 = await (await handle(t.ctx, siteReq('/projects/api/projects', { body: { ...manifestBody, watch: true }, cookie }))).json();
  assert.equal(r1.project.watched, true);
  assert.equal(r1.watch_note, undefined);
  assert.equal(typeof r1.project.risk_score, 'number');
  assert.ok(r1.project.risk_score < 100, 'node 16 ended and left-pad deprecated cost points');
  assert.ok(r1.project.open_findings >= 2);
  const r2 = await (await handle(t.ctx, siteReq('/projects/api/projects', { body: { ...manifestBody, files: ['requirements.txt'], watch: true }, cookie }))).json();
  assert.equal(r2.ok, true, 'still saved');
  assert.equal(r2.project.watched, false);
  assert.match(r2.watch_note, /Free has 1 watched project/);
  const me = await (await handle(t.ctx, siteReq('/projects/api/me', { method: 'GET', cookie }))).json();
  assert.equal(me.projects.filter((x) => x.watched).length, 1);
  assert.ok(me.projects.every((x) => 'risk_score' in x && 'open_findings' in x));
});

test('site watch: a new version of a library is one "version" change; a library that went away is not mailed', () => {
  const prev = [
    { key: 'lib:jquery@1.12.4', kind: 'library', name: 'jQuery', version: '1.12.4', status: 'vulnerable' },
    { key: 'lib:bootstrap@3.3.7', kind: 'library', name: 'Bootstrap', version: '3.3.7', status: 'ended' },
    { key: 'api:x', kind: 'api', name: 'X API', status: 'ended' },
  ];
  const next = [
    { key: 'lib:jquery@3.4.1', kind: 'library', name: 'jQuery', version: '3.4.1', status: 'vulnerable', note: '2 known vulnerabilities', url: 'https://osv.dev/vulnerability/GHSA-x', fix: 'update to 3.5.0' },
    { key: 'lib:angularjs@1.8.2', kind: 'library', name: 'AngularJS', version: '1.8.2', status: 'ended', date: '2021-12-31', url: 'https://example.org/eol', fix: 'move to Angular 19' },
  ];
  const d = diffItems(prev, next);
  assert.deepEqual(d.map((c) => c.type).sort(), ['gone', 'new', 'version']);
  assert.ok(!d.some((c) => c.type === 'gone' && /Bootstrap|jQuery/.test(c.what)), 'a website library that disappeared is not news');
  const v = d.find((c) => c.type === 'version');
  assert.equal(changeLine(v), 'jQuery: new version found, 3.4.1 (was 1.12.4), 2 known vulnerabilities. Replacement: update to 3.5.0.');
  assert.equal(changeLine(d.find((c) => c.type === 'new')), 'AngularJS 1.8.2: now ended (2021-12-31). Replacement: move to Angular 19.');
  // a new version that is fine is still news (the version found), with no replacement
  const ok = diffItems(prev.slice(0, 1), [{ key: 'lib:jquery@3.7.1', kind: 'library', name: 'jQuery', version: '3.7.1', status: 'ok' }]);
  assert.equal(changeLine(ok[0]), 'jQuery: new version found, 3.7.1 (was 1.12.4).');
  // an unknown status is never a change
  assert.deepEqual(diffItems(prev.slice(0, 1), [{ key: 'lib:jquery@9', kind: 'library', name: 'jQuery', version: '9', status: 'unknown' }]).filter((c) => c.type === 'version'), []);
  const mail = projectDigestEmail({ origin: 'https://scriptsold.com', footerOrigin: 'https://watch.scriptsold.com', groups: [{ project: { id: 7, name: 'scriptsold.com' }, changes: d }], unsubUrl: 'https://watch.scriptsold.com/u' });
  assert.match(mail.text, /Source \(https:\/\/osv\.dev\/vulnerability\/GHSA-x\)/);
  assert.equal((mail.text.match(/https:\/\/scriptsold\.com\/projects\//g) || []).length, 1, 'one link to the project page');
  assert.match(mail.text, /https:\/\/scriptsold\.com\/projects\/#p-7/);
});

test('projectRisk: websites and repositories scored the same way as the Scan page', () => {
  assert.deepEqual(projectRisk([]), { score: 100, points: 0, lines: [] });
  const r = projectRisk([
    { kind: 'library', name: 'AngularJS', version: '1.8.2', status: 'ended' },
    { kind: 'library', name: 'jQuery', version: '3.4.1', status: 'vulnerable' },
    { kind: 'library', name: 'Moment.js', version: '2.29.1', status: 'deprecated' },
    { kind: 'library', name: 'React', version: '17.0.2', status: 'behind' },
    { kind: 'library', name: 'Vue', version: '3.5.0', status: 'ok' },
  ]);
  assert.equal(r.points, 20 + 5 + 5 + 1);
  assert.equal(r.score, 69);
  assert.equal(openFindings([{ status: 'ended' }, { status: 'behind' }, { status: 'vulnerable' }, { status: 'ok' }]), 2);
});
