// Row 6847: "Watch this, free" under a scan result keeps the scan through sign-in, once, for 24 hours, never code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { siteNext } from '../src/api/links.js';
import { runCount } from '../src/api/scan-start.js';
import { PLAN_LIMITS } from '../src/lib/plan.js';
import { KEY, KEEP_MS, forgetWatch, keepWatch, keptWatch, wishNext } from '../public/scan/lib/kept-watch.js';
import { makeTestCtx } from './helpers/ctx.js';

const file = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const browser = () => { const m = new Map(); return { m, localStorage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) } }; };

test('a kept scan comes back within 24 hours and is gone after', () => {
  const w = browser();
  assert.equal(keepWatch(w, { kind: 'repo', target: 'expressjs/cors' }, '/scan/', 1000), true);
  assert.deepEqual(keptWatch(w, 1000 + KEEP_MS - 1), { at: 1000, page: '/scan/', body: { kind: 'repo', target: 'expressjs/cors' }, name: 'expressjs/cors' });
  assert.equal(keptWatch(w, 1000 + KEEP_MS), null);
  assert.equal(w.m.size, 0);
  keepWatch(w, { kind: 'site', target: 'https://www.example.com/pricing' }, '/scan/', 1000);
  assert.equal(keptWatch(w, 2000).name, 'example.com');
  forgetWatch(w);
  assert.equal(keptWatch(w, 2000), null);
});

test('only what a saved project keeps is stored: no code, no extra field, nothing unreadable', () => {
  const w = browser();
  keepWatch(w, { kind: 'manifest', files: ['package.json', 'go.mod'], packages: [{ eco: 'npm', name: 'request', version: '2.88.0', exact: true, text: 'SECRET' }], runtimes: [{ product: 'nodejs', version: '14', line: 'SECRET' }], code: 'SECRET' }, '/scan/', 5);
  assert.doesNotMatch(w.m.get(KEY), /SECRET/);
  assert.equal(keptWatch(w, 6).name, 'package.json and 1 more file');
  assert.equal(keepWatch(w, { kind: 'code', code: 'x' }), false);
  for (const bad of ['{', '{"at":1}', 'null', '{"at":1,"body":{"kind":"repo"}}']) { w.m.set(KEY, bad); assert.equal(keptWatch(w, 2), null, bad); }
  const refuses = { localStorage: { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } } };
  assert.equal(keepWatch(refuses, { kind: 'repo', target: 'a/b' }), false);
  assert.equal(keptWatch(refuses), null);
});

test('the sign-in email carries a website without its query, and nothing the projects API would refuse', async () => {
  assert.equal(wishNext({ kind: 'site', target: 'example.com/a?token=1#x' }), 'site:https://example.com/a');
  assert.equal(wishNext({ kind: 'manifest', files: ['a'] }), undefined);
  assert.equal(siteNext('site:https://example.com/a'), 'site:https://example.com/a');
  for (const bad of ['site:example.com', 'site:https://10.0.0.1/', 'site:https://localhost/', 'site:https://example.com/?a=1', 'site:javascript:alert(1)', 'repo:a/b']) assert.equal(siteNext(bad), null, bad);
  const t = await makeTestCtx();
  const SITE = 'https://scriptsold.com';
  const signin = (next) => handle(t.ctx, new Request(`${SITE}/projects/api/signin`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ email: 'dev@example.com', next }) }));
  assert.equal((await signin('site:https://example.com/a')).status, 202);
  await t.flush();
  assert.match(t.ses.last().body.Content.Simple.Body.Text.Data, /\/projects\/\?watch_site=https%3A%2F%2Fexample\.com%2Fa#confirm=/);
});

test('counts: the watch steps, never with seconds or for the page or the example alone', () => {
  for (const step of ['watch', 'watch_in', 'watch_back', 'watch_saved']) assert.deepEqual(runCount({ kind: 'website', step, seconds: 9 }), { kind: 'website', step, seconds: 0 });
  assert.equal(runCount({ kind: 'page', step: 'watch' }), null);
});

test('the words match what the free plan gives', () => {
  assert.equal(PLAN_LIMITS.free.watchedProjects, 1);
  assert.equal(PLAN_LIMITS.free.recheckHours, 168);
  assert.match(file('src/jobs/projects.js'), /DIGEST_DAYS = 7/);
  const s = file('public/scan/save-project.js');
  assert.match(s, /Free: one project watched at a time, checked every week, at most one email a week\./);
  assert.match(s, /watch: true/);
  const p = file('public/projects/projects.js');
  assert.match(p, /Sign in to watch \$\{w\.name\}\. Your scan is kept\./);
  assert.match(p, /plan === 'free' \? 'week' : 'day'/);
});
