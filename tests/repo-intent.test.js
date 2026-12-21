// Row 6119: Prescience's "Watch it every week" keeps the repository through sign-up, like the company and game wishes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../src/worker.js';
import { repoNext } from '../src/api/links.js';
import { makeTestCtx } from './helpers/ctx.js';

const SITE = 'https://scriptsold.com';
const signin = (t, body) => handle(t.ctx, new Request(`${SITE}/projects/api/signin`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body) }));

test('repo intent: only a target the projects API would store rides in the sign-in link', () => {
  assert.equal(repoNext('repo:expressjs/cors'), 'repo:expressjs/cors');
  assert.equal(repoNext('repo:gitlab.com/group/sub/project'), 'repo:gitlab.com/group/sub/project');
  assert.equal(repoNext('repo:https://github.com/expressjs/cors'), null);   // not the stored form
  assert.equal(repoNext('repo:https://evil.example/x'), null);
  assert.equal(repoNext('repo:../x'), null);
  assert.equal(repoNext('company:stripe.com'), null);
});

test('repo intent: the emailed link opens the projects page with ?watch_repo, and a bad one is dropped', async () => {
  const t = await makeTestCtx();
  assert.equal((await signin(t, { email: 'dev@example.com', next: 'repo:expressjs/cors' })).status, 202);
  await t.flush();
  assert.match(t.ses.last().body.Content.Simple.Body.Text.Data, /\/projects\/\?watch_repo=expressjs%2Fcors#confirm=/);
  assert.equal((await signin(t, { email: 'x@example.com', next: 'repo:https://evil.example/x' })).status, 202);
  await t.flush();
  assert.doesNotMatch(t.ses.last().body.Content.Simple.Body.Text.Data, /watch_repo|evil/);
});

test('repo intent: Prescience links its result to the offer, and the projects page offers it before and after sign-in', () => {
  const js = readFileSync('public/prescience/prescience.js', 'utf8');
  assert.match(js, /\/projects\/\?watch_repo=\$\{encodeURIComponent\(target\)\}/);
  const p = readFileSync('public/projects/projects.js', 'utf8');
  assert.match(p, /repoOffer\(false\)/);
  assert.match(p, /repoOffer\(true\)/);
  assert.match(p, /repoWish\(\) \? `repo:\$\{repoWish\(\)\}`/);
  assert.match(p, /kind: 'repo', target: r, watch: true/);
});
