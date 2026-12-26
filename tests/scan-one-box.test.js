// Row 6846: one box that takes code, a repository or a website; the finished example; the counts by kind and outcome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readInput, readingLine } from '../public/scan/read-input.js';
import { parseRepoUrl } from '../public/scan/repo.js';
import { scanStart, runCount } from '../src/api/scan-start.js';
import { exampleHtml, withExample } from '../scripts/scan-example.mjs';
import { makeTestCtx } from './helpers/ctx.js';

const file = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const REPOSITORIES = [
  'https://github.com/vercel/ai-chatbot', 'github.com/vercel/ai-chatbot', 'http://www.github.com/psf/requests/', 'git@github.com:pallets/flask.git', 'https://github.com/OsakaSaul/scriptsold-action/tree/main',
  'https://gitlab.com/gitlab-org/api/client-go', 'git@gitlab.com:group/project.git', 'https://bitbucket.org/atlassian/python-bitbucket', 'https://dev.azure.com/org/project/_git/repo', 'vercel/ai-chatbot',
];
const WEBSITES = [
  'https://example.com', 'example.com', 'www.example.co.uk', 'http://example.org/pricing?plan=1', 'mentionfox.com/', 'https://docs.github.com/en/rest', 'gist.github.com', 'bun.sh', 'shop.example.store/cart', '  https://example.io/#top  ',
];
const CODE = [
  'import requests\nrequests.get("https://nubela.co/proxycurl/api/v2/linkedin")', 'fetch("https://api.example.com/v1/x")', 'curl https://api.twitter.com/1.1/search/tweets.json', 'requests==2.19.0', 'console.log', 'package.json',
  '{"dependencies":{"request":"^2.88.0"}}', 'FROM node:14\nRUN npm ci', 'https://example.com\nhttps://example.org', '@babel/polyfill',
];

test('ten inputs of each kind are read right', () => {
  for (const x of REPOSITORIES) { assert.equal(readInput(x).kind, 'repository', x); assert.ok(parseRepoUrl(readInput(x).value), `${x} opens`); }
  for (const x of WEBSITES) assert.equal(readInput(x).kind, 'website', x);
  for (const x of CODE) assert.equal(readInput(x).kind, 'code', x);
  assert.equal(readInput(' \n ').kind, 'empty');
  assert.equal(readInput('https://github.com/vercel').kind, 'repository');   // the repository reader says what is missing
});

test('the page says how it reads the text and offers the other reading', () => {
  assert.deepEqual(readingLine(readInput('github.com/a/b')), { text: 'Reading this as a public repository.', other: 'code', offer: 'Not right? Treat it as code.' });
  assert.equal(readingLine(readInput('example.com')).other, 'code');
  assert.equal(readingLine(readInput('console.log')).other, 'website');
  assert.equal(readingLine(readInput('a = 1\nb = 2')).other, null);
  assert.equal(readingLine(readInput('requests==2.19.0')).text, 'Reading this as a dependency file (requirements.txt).');
  assert.equal(readingLine(readInput('')), null);
  assert.equal(readingLine({ kind: 'code', value: 'github.com/a/b' }, 'repository').offer, 'Not right? Treat it as a public repository.');
});

test('one box and one button; the example is finished, dated and marked; the package pages leave it out', () => {
  const html = file('public/scan/index.html');
  const form = html.slice(html.indexOf('<form id="scan-form"'), html.indexOf('</form>'));
  assert.equal((form.match(/<textarea|type="(text|url)"/g) || []).length, 1);
  assert.ok(form.includes('>Paste code, a repository address or a website</label>'));
  const registry = JSON.parse(file('data/registry.json'));
  assert.ok(html.includes(exampleHtml(registry)));
  assert.equal(withExample(html, registry), html);
  assert.ok(html.includes('Example: a script that calls an API that shut down on 4 July 2025.'));
  assert.ok(!file('public/package/npm/request/index.html').includes('id="example"'));
  assert.ok(!/[^\x00-\x7F]/.test(exampleHtml(registry)));
});

test('counts: kind, outcome and seconds, never anything that was typed', async () => {
  assert.equal(runCount({ kind: 'code', step: 'started', seconds: 9 }).seconds, 0);
  assert.equal(runCount({ kind: 'code', step: 'finished', seconds: 99999 }).seconds, 600);
  for (const bad of [{ kind: 'https://x.com', step: 'started' }, { kind: 'code', step: 'opened' }, { kind: 'page', step: 'started' }, { kind: 'code' }, { step: 'started' }]) assert.equal(runCount(bad), null);
  const { ctx } = await makeTestCtx({ seed: false });
  const send = (body) => scanStart(ctx, new Request('https://scriptsold.com/scan/api/start', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://scriptsold.com' }, body: JSON.stringify({ from: '/scan/', ...body }) }));
  for (const b of [{ kind: 'page', step: 'opened' }, { kind: 'repository', step: 'started' }, { kind: 'repository', step: 'finished', seconds: 6.4 }, { kind: 'repository', step: 'finished', seconds: 4 }, { kind: 'website', step: 'failed', seconds: 1 }, {}]) assert.equal((await send(b)).status, 204);
  assert.equal((await send({ kind: 'nope', step: 'started' })).status, 400);
  const runs = (await ctx.db.prepare('SELECT kind, step, n, seconds FROM scan_runs ORDER BY kind, step').all()).results.map((r) => [r.kind, r.step, r.n, r.seconds]);
  assert.deepEqual(runs, [['page', 'opened', 1, 0], ['repository', 'finished', 2, 10], ['repository', 'started', 1, 0], ['website', 'failed', 1, 1]]);
  assert.deepEqual((await ctx.db.prepare('SELECT n FROM scan_starts').all()).results.map((r) => r.n), [2]);   // the two starts; opens and ends are not starts
});
