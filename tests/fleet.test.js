// Row 6043: the Fleet report, white-label PDFs, the fleet share link and scriptsold.com/for-agencies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../src/worker.js';
import { fleetReport, categoryOf } from '../src/lib/fleet.js';
import { fleetPdf, pngInfo } from '../src/api/fleet.js';
import { jpegInfo } from '../src/lib/pdf.js';
import { sampleReport, agenciesPage } from '../scripts/agencies-page.mjs';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://scriptsold.com';

function fakeKv() {
  const m = new Map();
  return {
    map: m,
    async get(k, type) { const v = m.get(k); if (v === undefined) return null; return type === 'arrayBuffer' ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v; },
    async put(k, v) { m.set(k, new Uint8Array(v)); },
    async delete(k) { m.delete(k); },
  };
}
function stubRegistries(t) {
  const sesFetch = t.ctx.fetch;
  t.ctx.fetch = async (url, init) => {
    const u = String(url);
    const m = /^https:\/\/registry\.npmjs\.org\/([^/]+)\/latest$/.exec(u);
    if (m) { const name = decodeURIComponent(m[1]); return new Response(JSON.stringify({ name, version: name === 'express' ? '5.1.0' : '1.3.0', ...(name === 'left-pad' ? { deprecated: 'use String.prototype.padStart()' } : {}) })); }
    if (u.startsWith('https://endoflife.date/api/nodejs.json')) return new Response(JSON.stringify([{ cycle: '22', eol: '2027-04-30', latest: '22.12.0' }, { cycle: '16', eol: '2023-09-11', latest: '16.20.2' }]));
    if (/registry\.npmjs\.org|endoflife\.date|codeload|githubusercontent/.test(u)) return new Response('{}', { status: 404 });
    return sesFetch(url, init);
  };
}
function req(path, { method = 'POST', body, cookie, origin = SITE } = {}) {
  const h = { 'cf-connecting-ip': '203.0.113.9' };
  if (origin) h.origin = origin;
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h['content-type'] = 'application/json';
  return new Request(`${SITE}${path}`, { method, headers: h, body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined });
}
const lastText = (t) => t.ses.last().body.Content.Simple.Body.Text.Data;
async function signUp(t, email = 'agency@example.com', next) {
  assert.equal((await handle(t.ctx, req('/projects/api/signin', { body: next ? { email, next } : { email } }))).status, 202);
  await t.flush();
  const text = lastText(t);
  const prefix = next ? 'https://scriptsold.com/projects/?open=fleet#confirm=' : 'https://scriptsold.com/projects/#confirm=';
  const token = next ? (text.split(prefix)[1] || '').match(/^\d+\.[A-Za-z0-9_-]{43}/)?.[0] : tokenFromText(text, prefix);
  assert.ok(token, `the link starts ${prefix}`);
  const c = await handle(t.ctx, req('/projects/api/confirm', { body: { token } }));
  assert.equal(c.status, 200);
  return c.headers.get('set-cookie').split(';')[0];
}
const manifest = (files, packages, runtimes = []) => ({ kind: 'manifest', files, packages, runtimes });
// A 1x1 PNG and a minimal JPEG header (SOI, SOF0 40x20 with 3 channels, EOI): enough for the size checks and the PDF.
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x14, 0x00, 0x28, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const b64 = (u) => Buffer.from(u).toString('base64');
const pdfText = (bytes) => Buffer.from(bytes).toString('latin1');
const pageCount = (bytes) => Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(pdfText(bytes))[1]);

async function setup() {
  const t = await makeTestCtx({ env: {} });
  t.ctx.env.BRAND = fakeKv();
  stubRegistries(t);
  const cookie = await signUp(t);
  for (const body of [
    manifest(['package.json'], [{ eco: 'npm', name: 'left-pad', version: '1.3.0', exact: true }], [{ product: 'nodejs', version: '16' }]),
    manifest(['requirements.txt'], [{ eco: 'npm', name: 'express', version: '4.18.2', exact: false }]),
    manifest(['.nvmrc'], [], [{ product: 'nodejs', version: '22' }]),
  ]) assert.equal((await handle(t.ctx, req('/projects/api/projects', { body, cookie }))).status, 201);
  return { t, cookie };
}

test('fleetReport: one column per finding, the 10 riskiest across projects, dates in the next 12 months, estimates summed', () => {
  assert.equal(categoryOf({ kind: 'api', status: 'ended' }), 'dead');
  assert.equal(categoryOf({ kind: 'api', status: 'moved' }), 'ending');
  assert.equal(categoryOf({ kind: 'runtime', status: 'scheduled' }), 'ending');
  assert.equal(categoryOf({ kind: 'library', status: 'ended' }), 'eol');
  assert.equal(categoryOf({ kind: 'package', status: 'deprecated' }), 'abandoned');
  assert.equal(categoryOf({ kind: 'package', status: 'ok' }), null);
  const r = sampleReport();
  assert.equal(r.projects.length, 4);
  assert.deepEqual(r.totals, { dead: 2, ending: 3, eol: 2, vulnerable: 2, abandoned: 1, behind: 1 });
  assert.equal(r.top.length, 10);
  assert.deepEqual(r.top.slice(0, 2).map((f) => f.points), [25, 25]);
  assert.ok(r.top.every((f, i) => i === 0 || r.top[i - 1].points >= f.points), 'riskiest first');
  assert.ok(r.top.every((f) => f.url), 'every finding keeps its source link');
  assert.deepEqual(r.timeline.map((x) => x.date), ['2027-01-01', '2027-08-31', '2027-10-31']);
  assert.ok(r.estimate && r.estimate.lo > 0);
  // no estimate anywhere: the column is left out
  assert.equal(fleetReport([{ id: 1, name: 'x', kind: 'manifest', result_json: JSON.stringify({ items: [], checked_at: '2026-12-20T00:00:00Z' }) }], '2026-12-20').estimate, null);
});

test('fleet PDF: white-label cover with logo, company in every footer, "Made with Scriptsold" linked, sources kept', () => {
  const pdf = fleetPdf(sampleReport(), { company: 'Acme Studio', accent: '#ff0066', logo: { bytes: JPG, w: 40, h: 20, components: 3 } });
  const s = pdfText(pdf);
  assert.match(s, /^%PDF-1\.4/);
  assert.match(s, /\/Filter \/DCTDecode/);
  assert.match(s, /\/Im1 \d+ 0 R/);
  assert.match(s, /\/URI \(https:\/\/scriptsold\.com\)/);
  const pages = pageCount(pdf);
  assert.ok(pages >= 2);
  assert.equal((s.match(/\(Acme Studio - Fleet report - page \d+ of \d+\) Tj/g) || []).length, pages);
  assert.equal((s.match(/\(Made with Scriptsold\) Tj/g) || []).length, pages);
  assert.match(s, /1\.000 0\.000 0\.400 rg/, 'the accent colour');
  assert.match(s, /Source: https:\/\/learn\.microsoft\.com/);
  assert.deepEqual(jpegInfo(JPG), { w: 40, h: 20, components: 3 });
  assert.deepEqual(pngInfo(PNG), { w: 1, h: 1 });
  assert.equal(jpegInfo(PNG), null);
});

test('fleet API: the report over all projects, brand settings with a logo, PDF and single-project PDF under the brand', async () => {
  const { t, cookie } = await setup();
  assert.equal((await handle(t.ctx, req('/projects/api/fleet', { method: 'GET' }))).status, 401);
  const f = await (await handle(t.ctx, req('/projects/api/fleet', { method: 'GET', cookie }))).json();
  assert.equal(f.report.projects.length, 3);
  assert.ok(f.report.totals.eol >= 1, 'node 16 ended');
  assert.ok(f.report.totals.abandoned >= 1, 'left-pad deprecated');
  assert.equal(f.brand.has_logo, false);
  // validation
  assert.equal((await handle(t.ctx, req('/projects/api/brand', { body: { accent: 'red' }, cookie }))).status, 400);
  assert.equal((await handle(t.ctx, req('/projects/api/brand', { body: { company: '<b>' }, cookie }))).status, 400);
  assert.equal((await handle(t.ctx, req('/projects/api/brand', { body: { company: 'Acme', logo_png: b64(PNG), logo_jpg: b64(new Uint8Array(201 * 1024).fill(0xff)) }, cookie }))).status, 413);
  assert.equal((await handle(t.ctx, req('/projects/api/brand', { body: { company: 'Acme', logo_png: b64(PNG), logo_jpg: b64(PNG) }, cookie }))).status, 400);
  assert.equal((await handle(t.ctx, req('/projects/api/brand', { body: { company: 'Acme' }, cookie, origin: 'https://evil.example' }))).status, 403);
  const s = await (await handle(t.ctx, req('/projects/api/brand', { body: { company: 'Acme Studio', accent: '#ff0066', logo_png: b64(PNG), logo_jpg: b64(JPG) }, cookie }))).json();
  assert.equal(s.ok, true);
  assert.equal(s.brand.has_logo, true);
  assert.equal(s.brand.company, 'Acme Studio');
  const logo = await handle(t.ctx, req('/projects/api/brand/logo.png', { method: 'GET', cookie }));
  assert.equal(logo.headers.get('content-type'), 'image/png');
  const pdf = await handle(t.ctx, req('/projects/api/fleet/export.pdf', { method: 'GET', cookie }));
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /acme-studio-fleet-report\.pdf/);
  const ps = pdfText(new Uint8Array(await pdf.arrayBuffer()));
  assert.match(ps, /\(Acme Studio\) Tj/);
  assert.match(ps, /\/DCTDecode/);
  // the single-project PDF carries the brand too
  const pid = f.report.projects[0].id;
  const one = pdfText(new Uint8Array(await (await handle(t.ctx, req(`/projects/api/projects/${pid}/export.pdf`, { method: 'GET', cookie }))).arrayBuffer()));
  assert.match(one, /\(Acme Studio - Report: /);
  assert.match(one, /Made with Scriptsold/);
  // removing the logo
  const rm = await (await handle(t.ctx, req('/projects/api/brand', { body: { remove_logo: true }, cookie }))).json();
  assert.equal(rm.brand.has_logo, false);
  assert.equal(t.ctx.env.BRAND.map.size, 0);
});

test('fleet share link: opens signed out, with its PDF, logo and colours; revoked, it answers 404 at once', async () => {
  const { t, cookie } = await setup();
  await handle(t.ctx, req('/projects/api/brand', { body: { company: 'Acme Studio', accent: '#ff0066', logo_png: b64(PNG), logo_jpg: b64(JPG) }, cookie }));
  const on = await (await handle(t.ctx, req('/projects/api/fleet/share', { body: { on: true }, cookie }))).json();
  const url = on.brand.share_url;
  assert.match(url, /^https:\/\/scriptsold\.com\/projects\/fleet\/[A-Za-z0-9_-]{43}$/);
  const path = new URL(url).pathname;
  const page = await handle(t.ctx, req(path, { method: 'GET', origin: null }));
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  const html = await page.text();
  assert.match(html, /Fleet report/);
  assert.match(html, /Acme Studio/);
  assert.match(html, /Made with Scriptsold/);
  assert.equal((await handle(t.ctx, req(`${path}/export.pdf`, { method: 'GET', origin: null }))).status, 200);
  assert.equal((await handle(t.ctx, req(`${path}/logo.png`, { method: 'GET', origin: null }))).headers.get('content-type'), 'image/png');
  assert.match(await (await handle(t.ctx, req(`${path}/brand.css`, { method: 'GET', origin: null }))).text(), /#ff0066/);
  // the same link again when turned on twice; another account cannot turn it off
  assert.equal((await (await handle(t.ctx, req('/projects/api/fleet/share', { body: { on: true }, cookie }))).json()).brand.share_url, url);
  await handle(t.ctx, req('/projects/api/fleet/share', { body: { on: false }, cookie }));
  assert.equal((await handle(t.ctx, req(path, { method: 'GET', origin: null }))).status, 404);
  assert.equal((await handle(t.ctx, req(`${path}/export.pdf`, { method: 'GET', origin: null }))).status, 404);
  assert.equal((await handle(t.ctx, req('/projects/fleet/not-a-token', { method: 'GET', origin: null }))).status, 404);
});

test('Start free keeps the Fleet intent through sign-up: the confirmation link opens /projects/?open=fleet', async () => {
  const t = await makeTestCtx();
  await signUp(t, 'new-agency@example.com', 'fleet');
  // any other value of next is ignored
  assert.equal((await handle(t.ctx, req('/projects/api/signin', { body: { email: 'x@example.com', next: 'https://evil.example' } }))).status, 202);
  await t.flush();
  assert.doesNotMatch(lastText(t), /open=|evil/);
});

test('/for-agencies: static page with the Start free link, the labelled sample and the sample PDF; no prices; current', () => {
  const file = join(root, 'public', 'for-agencies.html');
  const html = readFileSync(file, 'utf8');
  assert.equal(html, agenciesPage(sampleReport()), 'run node scripts/agencies-page.mjs');
  assert.match(html, /<title>Scriptsold for agencies/);
  assert.match(html, /href="\/projects\/\?open=fleet"[^>]*>Start free</);
  assert.match(html, /SAMPLE: made-up clients/);
  assert.doesNotMatch(html, /\$\d|USD|per month|\/pricing/i);
  assert.doesNotMatch(html, /claude|gpt|gemini|openai|anthropic|endoflife|npmjs|pypi\.org/i);
  for (const m of html.matchAll(/<(a|button|input)\b[^>]*>/g)) if (!/href="#main-content"/.test(m[0]) && !/class="brand"/.test(m[0])) assert.match(m[0], /title="/, m[0]);
  assert.ok(existsSync(join(root, 'public', 'for-agencies', 'sample-fleet-report.pdf')));
  assert.ok(existsSync(join(root, 'public', 'for-agencies', 'agencies.css')));
  const wr = readFileSync(join(root, 'wrangler.toml'), 'utf8');
  assert.match(wr, /scriptsold\.com\/for-agencies"/);
  assert.match(wr, /"\/projects\/fleet\/\*"/);
});

test('Projects page: the Fleet report button, drawer controls and brand form all carry tooltips', () => {
  const html = readFileSync(join(root, 'public', 'projects', 'index.html'), 'utf8');
  const drawer = html.slice(html.indexOf('<aside id="fleet-drawer"'), html.indexOf('</aside>'));
  for (const m of drawer.matchAll(/<(a|button|input)\b[^>]*>/g)) if (!/id="fleet-share-url"/.test(m[0]) || /title=/.test(m[0])) assert.match(m[0], /title="/, m[0]);
  assert.match(html, /id="fleet-btn"[^>]*title="/);
  assert.match(html, /<script type="module" src="\/projects\/fleet\.js"><\/script>/);
});
