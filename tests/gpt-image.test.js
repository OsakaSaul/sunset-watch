// Row 7310: scriptsold.com/openai-gpt-image-2/: the change for code that names gpt-image-2, the words around it, and the places
// that lead to the page. Patches are applied with git itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guessLang, kindOfFile, makePatch, MODELS, tokens, WAYS } from '../public/openai-gpt-image-2/patch.js';
import { byHand, END, endsLine, note, steps, tests, wayName, wayOk } from '../public/openai-gpt-image-2/kit.js';
import { FIXES } from '../src/lib/plan.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const one = (path, text, way = 'flare') => makePatch([{ path, text }], way);
const rows = (r) => r.changed.flatMap((c) => c.rows.map((x) => x.after));
const why = (r) => r.places.filter((p) => p.state === 'hand').map((p) => p.why);
const F = 'gpt-image-2.6-flare';

test('the name changes where it is used, in code and in settings', () => {
  for (const [path, before, after] of [
    ['a.py', 'r = client.images.generate(model="gpt-image-2", prompt=p)', `r = client.images.generate(model="${F}", prompt=p)`],
    ['a.py', 'M = os.getenv("IMAGE_MODEL", "gpt-image-2")', `M = os.getenv("IMAGE_MODEL", "${F}")`],
    ['a.ts', "const m = process.env.M ?? 'gpt-image-2'\n/** x */", `const m = process.env.M ?? '${F}'`],
    ['a.ts', "model: openai.image('gpt-image-2-2026-04-21'),", `model: openai.image('${F}'),`],
    ['a.ts', "tools: [{ type: 'image_generation', model: 'gpt-image-2' }],", `tools: [{ type: 'image_generation', model: '${F}' }],`],
    ['a.php', "<?php\n$b = ['model' => 'gpt-image-2'];", `$b = ['model' => '${F}'];`],
    ['a.go', 'p := x{Model: openai.ImageModelGPTImage2}', `p := x{Model: openai.ImageModel("${F}")}`],
    ['A.java', 'b.model(ImageModel.GPT_IMAGE_2);', `b.model(ImageModel.of("${F}"));`],
    ['a.rb', "option :default_image_model, 'gpt-image-2'", `option :default_image_model, '${F}'`],
    ['a.sh', `curl https://api.openai.com/v1/images/generations -d '{"model": "gpt-image-2"}'`, `curl https://api.openai.com/v1/images/generations -d '{"model": "${F}"}'`],
    ['a.sh', 'MODEL="${IMAGE_MODEL:-gpt-image-2}"', `MODEL="\${IMAGE_MODEL:-${F}}"`],
    ['.env.example', 'OPENAI_IMAGE_MODEL=gpt-image-2', `OPENAI_IMAGE_MODEL=${F}`],
    ['c.yaml', 'image:\n  model: gpt-image-2', `model: ${F}`],
    ['c.json', '{\n  "imageModel": "gpt-image-2"\n}', `"imageModel": "${F}"`],
  ]) assert.deepEqual(rows(one(path, before)), [after], before);
  assert.match(one('a.py', 'r = f(model="gpt-image-2")', 'sunburst').diff, /\+r = f\(model="gpt-image-2\.6-sunburst"\)/);
  assert.throws(() => one('a.py', 'x', 'moon'));
});

test('what is not the model stays: other models, comments, sentences, folders, checks that go on being true', () => {
  for (const [path, text] of [
    ['a.py', 'm = "gpt-image-2.5-flare"'], ['a.py', 'm = "gpt-image-2-vip"'], ['a.py', '# model="gpt-image-2"'], ['a.py', '"""\nUse `gpt-image-2` or "gpt-image-2".\n"""'],
    ['a.py', 'D = Path.home() / ".config" / "gpt-image-2"'], ['a.ts', "if (model.startsWith('gpt-image-2')) x();"], ['a.php', "<?php if (strpos($model, 'gpt-image-2') === 0) {}"],
    ['a.ts', "throw new Error('Pictures come from gpt-image-2 here');"], ['package.json', '{"keywords": ["gpt-image-2"]}'], ['a.sh', 'echo "usage: gpt-image-2 <prompt>"'],
  ]) { const r = one(path, text); assert.deepEqual(r.places, [], text); assert.equal(r.diff, ''); }
});

test('names that are not OpenAI\'s are shown and left alone', () => {
  assert.match(why(one('a.ts', "const m = 'openai/gpt-image-2';"))[0], /another company/);
  assert.match(why(one('.env.example', 'IMAGE_MODEL=openai/gpt-image-2'))[0], /another company/);
  assert.match(why(one('a.py', 'c = AzureOpenAI(azure_endpoint=e)\nr = c.images.generate(model="gpt-image-2")'))[0], /Azure.*March 1, 2027/);
  assert.match(why(one('a.py', 'c = OpenAI(base_url="https://api.reseller.io/v1")\nr = c.images.generate(model="gpt-image-2")'))[0], /api\.reseller\.io/);
  assert.equal(rows(one('a.py', 'litellm.image_generation(model="openai/gpt-image-2", prompt=p)')).length, 1, 'LiteLLM asks OpenAI itself');
  for (const r of [one('a.ts', "const m = 'openai/gpt-image-2';")]) assert.equal(r.diff, '');
});

test('a list never gets the same name twice', () => {
  const two = one('a.ts', "const L = ['gpt-image-2', 'gpt-image-2-2026-04-21'];\nconst M = {\n  'gpt-image-2': 1,\n  'gpt-image-2-2026-04-21': 2,\n};");
  assert.deepEqual(two.places.map((p) => p.state), ['hand', 'patched', 'hand']);
  assert.equal((two.diff.match(/^\+\s+'gpt-image-2\.6-flare': 1/gm) || []).length, 1);
  const has = one('a.ts', "const L = ['gpt-image-2', 'gpt-image-2.6-flare'];\nconst model = 'gpt-image-2';");
  assert.match(why(has)[0], /in this file already/);
  assert.deepEqual(rows(has), [`const model = '${F}';`]);
});

test('names that ended before: the call is changed, a list is left', () => {
  assert.deepEqual(rows(one('a.py', 'r = c.images.generate(model="gpt-image-1", prompt=p)')), [`r = c.images.generate(model="${F}", prompt=p)`]);
  assert.match(why(one('a.py', 'A = "gpt-image-2.5-flare"\nr = c.images.generate(model="gpt-image-1.5", prompt=p)'))[0], /December 1, 2026/);
  assert.deepEqual(one('a.py', 'OLD = ["gpt-image-1", "dall-e-3"]').places, []);
});

test('the notes: quality words, a leftover setting, a table of prices, batches', () => {
  assert.deepEqual(['low', 'medium', 'high'].map((q) => [tokens('old', q), tokens('new', q)]), [[196, 824], [1756, 1449], [7024, 1756]]);
  assert.equal(tokens('new', 'max'), tokens('old', 'high'));
  const n = (t) => one('a.py', `r = c.images.edit(model="gpt-image-2", ${t})`).notes.map((x) => x.note).join(' ');
  assert.match(n('quality="low"'), /824 tokens .* instead of 196/);
  assert.match(n('quality="high"'), /1,756 tokens .* instead of 7,024/);
  assert.equal(n('quality="medium"'), '');
  assert.match(n('input_fidelity="high"'), /Take input_fidelity out/);
  assert.match(one('a.py', 'COST = {"gpt-image-2": 0.053}').notes[0].note, /table of costs/);
  assert.match(one('a.py', 'b = {"model": "gpt-image-2"}\nc.batches.create(endpoint="/v1/images/generations")').notes[0].note, /Batch/);
});

test('git applies the patch, also with Windows line ends and without a last line end', () => {
  const files = [{ path: 'a.py', text: 'x = 1\r\nm = "gpt-image-2"\r\n' }, { path: 'b.json', text: '{ "model": "gpt-image-2" }' }];
  const dir = mkdtempSync(join(tmpdir(), 'gi-'));
  for (const f of files) writeFileSync(join(dir, f.path), f.text);
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir });
  writeFileSync(join(dir, 'fix.patch'), makePatch(files, 'flare').diff);
  const g = spawnSync('git', ['apply', '--whitespace=nowarn', 'fix.patch'], { cwd: dir, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  assert.equal(readFileSync(join(dir, 'a.py'), 'utf8'), `x = 1\r\nm = "${F}"\r\n`);
  assert.equal(readFileSync(join(dir, 'b.json'), 'utf8'), `{ "model": "${F}" }`);
});

test('the kind of a file and of pasted code', () => {
  assert.deepEqual(['a.tsx', '.env.example', 'Dockerfile', 'x.txt', 'a.yml'].map(kindOfFile), ['js', 'env', 'docker', null, 'yaml']);
  assert.deepEqual(['r = c.images.generate(model="gpt-image-2")', 'IMAGE_MODEL=gpt-image-2', '{\n "model": "gpt-image-2"\n}', "const a = { model: 'gpt-image-2' };"].map(guessLang), ['py', 'env', 'json', 'js']);
});

test('steps, tests and the note for the boss', () => {
  const r = one('a.py', 'r = c.images.edit(model="gpt-image-2", quality="low")\nm = "openai/gpt-image-2"');
  assert.match(steps('flare', r).join(' '), /git apply fix\.patch.*one edit of an existing picture/);
  assert.ok(tests(r, 'flare').some(([a]) => a === 'An edit of an existing picture'));
  assert.ok(tests(r, 'flare').some(([a]) => a === 'a.py, line 1'));
  const t = note(r, 'sunburst', { now: END - 1 });
  assert.match(t, /2 places in 1 file .*A change is written for 1 of them\. 1 place needs a person\./);
  assert.match(t, /GPT Image 2\.6 Sunburst/);
  assert.match(note(r, 'flare', { now: END }), /has switched off/);
  assert.match(endsLine(END - 1), /stops answering/);
  assert.doesNotMatch(t, /—|\$|_/);
  assert.equal(wayOk('x'), 'flare');
  assert.deepEqual(FIXES['openai-gpt-image-2'].ways, WAYS);
  for (const w of WAYS) { assert.ok(wayName(w)); assert.ok(byHand(w)[0].request.includes(MODELS[w])); }
});

test('the page: the answer first, tooltips, no price of ours, and the numbers of the sum', () => {
  const html = read('public/openai-gpt-image-2/index.html');
  assert.match(html, /<h1[^>]*>gpt-image-2 stops on February 10\./);
  assert.match(html, /<link rel="canonical" href="https:\/\/scriptsold\.com\/openai-gpt-image-2\/">/);
  assert.doesNotMatch(html, /—|\$\s?\d/);
  for (const [m, q] of [['old', 'low'], ['new', 'low'], ['old', 'medium'], ['new', 'medium'], ['old', 'high'], ['new', 'high'], ['new', 'xhigh'], ['new', 'max']]) assert.ok(html.includes(`>${tokens(m, q).toLocaleString('en-US')}</td>`), `${m} ${q}`);
  for (const [tag] of html.slice(html.indexOf('<main')).matchAll(/<(?:a|button|input|textarea)\b[^>]*>/g)) assert.match(tag, /title="/, tag);
  const paid = read('public/openai-gpt-image-2/whole-fix.html');
  assert.match(paid, /noindex/);
  assert.match(paid, /src="\/openai-gpt-image-2\/fix\.js"/);
  for (const f of ['app.js', 'fix.js', 'view.js', 'kit.js', 'patch.js', 'sitemap.xml']) assert.ok(existsSync(new URL(`../public/openai-gpt-image-2/${f}`, import.meta.url)), f);
});

test('every place that names the model leads to it', () => {
  assert.match(read('public/calendar/openai-gpt-image-2/index.html'), /https:\/\/scriptsold\.com\/openai-gpt-image-2\//);
  assert.match(read('public/scan/scan.js'), /'\/openai-gpt-image-2\/'/);
  assert.doesNotMatch(read('public/scan/scan.js'), /el\('\w+', \{[^}]*\}, el\(/, 'a link given to el() as text is shown as an address');
  assert.match(read('public/pricing.html'), /href="\/openai-gpt-image-2\/"/);
  const toml = read('wrangler.toml');
  assert.match(toml, /scriptsold\.com\/openai-gpt-image-2\*/);
  for (const p of ['api', 'fix']) assert.ok(toml.includes(`"/openai-gpt-image-2/${p}/*"`));
});
