// Row 7307: scriptsold.com/gpt-4o/: the change for code that asks gpt-4o, gpt-4o-mini, gpt-4.1 or gpt-4.1-mini, the words around it,
// and the places that lead to the page. The changed code runs against a stand-in for the vendor that enforces its published rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guessLang, makePatch, MODELS, nameFor, WAYS } from '../public/gpt-4o/patch.js';
import { byHand, ENDS, endsLine, note, steps, tests, wayName, wayOk } from '../public/gpt-4o/kit.js';
import { FIXES } from '../src/lib/plan.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const one = (path, text, way = 'luna') => makePatch([{ path, text }], way);
const rows = (r) => r.changed.flatMap((c) => c.rows.map((x) => x.after.trim()));
const L = 'gpt-6-luna';

/** The changed text, made by git itself. */
function applied(path, text, way) {
  const r = one(path, text, way);
  const dir = mkdtempSync(join(tmpdir(), 'g4-'));
  writeFileSync(join(dir, path), text);
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir });
  writeFileSync(join(dir, 'fix.patch'), r.diff);
  const g = spawnSync('git', ['apply', '--whitespace=nowarn', 'fix.patch'], { cwd: dir, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  return readFileSync(join(dir, path), 'utf8');
}

/** OpenAI's published rules for gpt-6-luna and gpt-6-sol, read on 30 December 2026. */
function vendor(url, b) {
  if (!Object.values(MODELS).includes(b.model)) return [404, `The model ${b.model} does not exist`];
  const chat = url === '/v1/chat/completions';
  if (chat ? 'reasoning' in b : 'reasoning_effort' in b) return [400, 'Unknown parameter'];
  if ('max_tokens' in b || (!chat && 'max_completion_tokens' in b)) return [400, 'Unsupported parameter: max_tokens'];
  if ('prediction' in b) return [400, 'Unsupported parameter: prediction'];
  const effort = (chat ? b.reasoning_effort : b.reasoning && b.reasoning.effort) || 'medium';
  if (effort !== 'none') for (const k of ['temperature', 'top_p', 'logprobs', 'top_logprobs']) if (k in b) return [400, `Unsupported parameter: ${k}`];
  if (effort !== 'none' && chat && (b.tools || b.functions)) return [400, 'Function calling needs reasoning_effort none'];
  return [200, 'fine'];
}

test('the changed request is accepted by the rules of the new model, the old one and a bare new name are not', async () => {
  const server = createServer((q, s) => { let t = ''; q.on('data', (c) => { t += c; }).on('end', () => { const [status, text] = vendor(q.url, JSON.parse(t)); s.writeHead(status).end(text); }); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => (await fetch(base + path, { method: 'POST', body: JSON.stringify(body) })).status;
  const openai = { chat: { completions: { create: (b) => post('/v1/chat/completions', b) } }, responses: { create: (b) => post('/v1/responses', b) } };
  const run = (code) => new Function('openai', 'fetch', 'post', `return (async () => { ${code}\n })()`)(openai, (u, o) => fetch(base + new URL(u).pathname, o), post);
  try {
    for (const [code, bareWorks] of [
      ['return openai.chat.completions.create({ model: "gpt-4o", messages: [], temperature: 0.2, max_tokens: 500 });', false],
      ["return openai.chat.completions.create({\n  model: 'gpt-4o-mini',\n  messages: [],\n  tools: [{ type: 'function' }],\n});", false],
      ["return openai.chat.completions.create({ model: 'gpt-4.1-2025-04-14', messages: [], logprobs: true });", false],
      ["const MODEL = 'gpt-4.1-mini';\nreturn openai.responses.create({ model: MODEL, input: 'x', top_p: 0.5, max_output_tokens: 90 });", false],
      ["const max_tokens = 5;\nreturn (await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'gpt-4o', messages: [], max_tokens }) })).status;", false],
      ["return openai.chat.completions.create({ model: 'gpt-4o', messages: [] });", true],
    ]) {
      assert.equal(await run(code), 404, `before: ${code}`);
      assert.equal(await run(code.replace(/gpt-4[\w.-]+/, L)), bareWorks ? 200 : 400, `only the name: ${code}`);
      for (const way of WAYS) assert.equal(await run(applied('a.js', code, way)), 200, `${way}: ${code}`);
    }
  } finally { server.close(); }
});

test('settings files, not only code', () => {
  for (const [path, before, after] of [
    ['.env.example', 'OPENAI_API_KEY=\nOPENAI_MODEL=gpt-4o # default', `OPENAI_MODEL=${L} # default`],
    ['docker-compose.yml', 'services:\n  app:\n    environment:\n      - OPENAI_MODEL=${OPENAI_MODEL:-gpt-4o-mini}', `- OPENAI_MODEL=\${OPENAI_MODEL:-${L}}`],
    ['config.yaml', 'llm:\n  model: gpt-4.1', `model: ${L}`],
    ['config.json', '{\n  "model": "gpt-4.1-mini",\n  "x": 1\n}', `"model": "${L}",`],
  ]) assert.deepEqual(rows(one(path, before)), [after], path);
  assert.match(one('config.json', '{\n  "model": "gpt-4o",\n  "temperature": 0.2\n}').notes[0].note, /reasoning_effort "none"/);
});

test('a line that only names a model is no break', () => {
  for (const [path, text, why] of [
    ['a.ts', "const PRICES = { 'gpt-4o': { input: 2.5 }, 'gpt-4o-mini': { input: 0.15 } };", /table/], ['a.ts', "const list = ['gpt-4o', 'gpt-4.1'];", /list/],
    ['a.ts', "export type M = 'gpt-4o' | 'gpt-4o-mini';", /list/], ['a.ts', '// uses gpt-4o', /comment/], ['tests/a.test.js', "ask({ model: 'gpt-4o' })", /test/],
  ]) { const r = one(path, text); assert.deepEqual([r.places, r.diff], [[], ''], text); assert.match(r.listed[0].why, why, text); }
});

test('what is not one of these models stays', () => {
  for (const name of ['gpt-4o-transcribe', 'gpt-4o-mini-tts', 'gpt-4-turbo', 'my-gpt-4o', 'gpt-6-luna', 'gpt-audio-1.5', 'gpt-realtime-2.1']) assert.equal(one('a.py', `r = c.chat.completions.create(model="${name}", messages=m)`).diff, '', name);
});

test('lines for a person: a gateway, a trained model, the voice family of January 20', () => {
  const why = (t) => { const r = one('a.py', t); assert.equal(r.diff, '', t); return r.places[0].why; };
  assert.match(why('x = litellm.completion(model="openai/gpt-4o", messages=m)'), /gateway/);
  assert.match(why('m = "ft:gpt-4o-mini-2024-07-18:acme::x"'), /same day/);
  assert.match(why('v = client.realtime.connect(model="gpt-realtime")'), /January 20, 2027.*gpt-realtime-2\.1/);
  assert.match(why('v = client.chat.completions.create(model="gpt-audio", messages=m)'), /January 20, 2027.*gpt-audio-1\.5/);
});

test('a call of another vendor\'s model gets no setting for OpenAI', () => {
  const r = one('a.ts', "const modelName = 'gpt-4o';\nawait generateText({ model: anthropic('claude-x'), prompt });\nawait generateText({ model: google(name), prompt });\nawait generateText({ model: openai(modelName), prompt });");
  const all = rows(r).join('\n');
  assert.doesNotMatch(all, /anthropic|google/);
  assert.match(all, /openai\(modelName\), providerOptions: \{ openai: \{ reasoningEffort: 'none' \} \}/);
});

test('languages we do not compile come as a second patch, and every changed file has a name to show', () => {
  const r = one('a.go', 'package main\nvar r = openai.ChatCompletionRequest{\n\tModel: openai.GPT4oMini,\n\tMaxTokens: 20,\n\tMessages: msgs,\n}\n');
  assert.equal(r.diff, '');
  assert.match(r.draftDiff, /ReasoningEffort: "none"[\s\S]*MaxCompletionTokens: 20/);
  assert.deepEqual([r.changed[0].name, r.langs], ['Go', ['go']]);
  assert.ok(steps('luna', r).some((s) => /second patch/.test(s)));
  assert.equal(guessLang('r = client.chat.completions.create(model="gpt-4o", messages=m)'), 'py');
  assert.equal(guessLang('OPENAI_MODEL=gpt-4o'), 'env');
  assert.ok(nameFor('env'));
});

test('steps, tests, the end and the note for the boss', () => {
  const r = one('a.py', 'r = client.chat.completions.create(model="gpt-4o", messages=m)\nv = client.realtime.connect(model="gpt-realtime")\n# gpt-4o');
  assert.match(steps('luna', r).join(' '), /git apply fix\.patch/);
  assert.doesNotMatch(steps('luna', r).join(' '), /Only the name changes/);
  assert.match(steps('luna', one('.env.example', 'OPENAI_MODEL=gpt-4o')).join(' '), /Only the name changes here\. Where your code sends the request/);
  assert.ok(tests(r, 'luna').length >= 6);
  assert.match(endsLine(r, ENDS - 1), /stop answering on January 14, 2027.*January 20, 2027.*1 more line only names/);
  assert.match(endsLine(null, ENDS), /stopped answering/);
  const t = note(r, 'luna', { now: ENDS - 1 });
  assert.match(t, /2 lines in 1 file .*A change is written for 1\. 1 line needs a person\./);
  assert.match(t, /successor OpenAI names/);
  assert.match(note(r, 'sol', { now: ENDS }), /has switched off[\s\S]*larger model/);
  assert.doesNotMatch(t, /—|\$|_/);
  assert.equal(wayOk('x'), 'luna');
  assert.deepEqual(FIXES['gpt-4o'].ways, WAYS);
  for (const w of WAYS) { const b = byHand(w)[0]; assert.ok(b.request.includes(wayName(w))); assert.equal(vendor('/v1/chat/completions', JSON.parse(b.request.split('\n\n')[1]))[0], 200); }
});

test('the page: the answer first, tooltips, no typed price, the other family named', () => {
  const html = read('public/gpt-4o/index.html');
  assert.match(html, /<h1[^>]*>gpt-4o, gpt-4o-mini and gpt-4\.1 stop on January 14\./);
  assert.match(html, /<link rel="canonical" href="https:\/\/scriptsold\.com\/gpt-4o\/">/);
  assert.match(html, /January 20, 2027/);
  assert.doesNotMatch(html, /—|\$\s?\d/);
  for (const [tag] of html.slice(html.indexOf('<main')).matchAll(/<(?:a|button|input|textarea)\b[^>]*>/g)) assert.match(tag, /title="/, tag);
  const paid = read('public/gpt-4o/whole-fix.html');
  assert.match(paid, /noindex/);
  assert.match(paid, /src="\/gpt-4o\/fix\.js"/);
  for (const f of ['app.js', 'fix.js', 'view.js', 'kit.js', 'patch.js', 'sitemap.xml']) assert.ok(existsSync(new URL(`../public/gpt-4o/${f}`, import.meta.url)), f);
});

test('every place that names the models leads to it, and the voice names do not', () => {
  for (const id of ['openai-gpt-4o', 'openai-gpt-4o-mini', 'openai-gpt-4-1', 'openai-gpt-4-1-mini']) assert.match(read(`public/calendar/${id}/index.html`), /https:\/\/scriptsold\.com\/gpt-4o\//, id);
  assert.doesNotMatch(read('public/calendar/openai-gpt-4o-audio/index.html'), /scriptsold\.com\/gpt-4o\//);
  const re = new RegExp(read('public/scan/scan.js').match(/\/(\^openai-gpt-4\S+\$)\/\.test\(api\.id\)/)[1]);
  assert.deepEqual(['openai-gpt-4o', 'openai-gpt-4-1-mini', 'openai-gpt-4o-audio', 'openai-gpt-4-1-nano', 'openai-gpt-4-turbo'].map((id) => re.test(id)), [true, true, false, false, false]);
  assert.match(read('public/pricing.html'), /href="\/gpt-4o\/"/);
  const toml = read('wrangler.toml');
  assert.match(toml, /scriptsold\.com\/gpt-4o\*/);
  for (const p of ['api', 'fix']) assert.ok(toml.includes(`"/gpt-4o/${p}/*"`));
});
