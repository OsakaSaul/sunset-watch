// Row 7309: scriptsold.com/gemini-flash-vertex/: who is hit (Google Cloud) and who is not (an API key), and the change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { WAYS, WHY, guessLang, levelFor, makePatch, nameFor } from '../public/gemini-flash-vertex/patch.js';
import { byHand, endsLine, note, steps, tests as testList, wayName, wayOk } from '../public/gemini-flash-vertex/kit.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const one = (path, text, way) => makePatch([{ path, text }], way);
/** The files after "git apply". */
function applied(files, way) {
  const dir = mkdtempSync(join(tmpdir(), 'gemini-'));
  execFileSync('git', ['init', '-q', dir]);
  for (const f of files) { mkdirSync(dirname(join(dir, f.path)), { recursive: true }); writeFileSync(join(dir, f.path), f.text); }
  execFileSync('git', ['-C', dir, '-c', 'core.autocrlf=false', 'apply', '-'], { input: makePatch(files, way).diff });
  return files.map((f) => readFileSync(join(dir, f.path), 'utf8'));
}
const CLOUD = 'from google import genai\nclient = genai.Client(vertexai=True, project="p", location="global")\n';
const call = (m = 'gemini-3.6-flash', more = '') => `client.models.generate_content(\n    model="${m}",\n    contents=text,\n${more})\n`;

test('who is hit: Google Cloud, not an API key, not a service in between', () => {
  const count = (path, text) => { const r = one(path, text); return [r.places.length, r.keyed, r.other, r.unsure]; };
  assert.deepEqual(count('a.py', CLOUD + call()), [1, 0, 0, 0]);
  assert.deepEqual(count('a.py', `client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])\n${call()}`), [0, 1, 0, 0]);
  assert.deepEqual(count('a.py', `client = genai.Client(vertexai=False, api_key=k)\n${call()}`), [0, 1, 0, 0], 'vertexai=False is an API key');
  assert.deepEqual(count('a.py', call()), [1, 0, 0, 1], 'nothing in the code tells');
  assert.deepEqual(count('a.js', "createOpenRouter()('google/gemini-3.6-flash')"), [0, 0, 1, 0]);
  assert.deepEqual(count('a.yaml', 'model: vertex_ai/gemini-3.6-flash\nother: gemini/gemini-3.7-flash\n'), [1, 1, 0, 0], 'the name in front decides');
  assert.deepEqual(count('a.sh', 'curl "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent"'), [0, 1, 0, 0]);
  assert.deepEqual(count('a.sh', 'curl "https://aiplatform.googleapis.com/v1/projects/p/locations/global/publishers/google/models/gemini-3.7-flash:generateContent"'), [1, 0, 0, 0]);
  assert.deepEqual(count('a.py', CLOUD + call('gemini-3.6-flash-lite') + call('gemini-3.6-flash-preview')), [0, 0, 0, 0], 'other names stay');
  assert.deepEqual(count('README.md', CLOUD + call()), [0, 0, 0, 0], 'a text is not a call');
});

test('another file of the project can say which service it is; the person can say it too', () => {
  const settings = { path: 'config.py', text: 'MODEL = "gemini-3.6-flash"\n' };
  assert.equal(makePatch([settings, { path: 'a.py', text: CLOUD }]).unsure, 0);
  assert.equal(makePatch([settings, { path: 'a.py', text: 'k = os.environ["GEMINI_API_KEY"]' }]).keyed, 1);
  const both = [settings, { path: 'a.py', text: CLOUD + call() }, { path: 'b.py', text: 'k = os.environ["GEMINI_API_KEY"]' }];
  assert.deepEqual([makePatch(both).places.length, makePatch(both).unsure], [2, 1]);
  assert.deepEqual([makePatch(both, 'hydrogen.sure').places.length, makePatch(both, 'hydrogen.sure').unsure], [1, 1], '"with an API key" leaves the unclear line out');
});

test('the name and the thinking setting change, and git takes the patch', () => {
  const more = '    config=types.GenerateContentConfig(thinking_config=types.ThinkingConfig(thinking_budget=2048)),\n';
  const files = [{ path: 'src/a.py', text: CLOUD + call('gemini-3.6-flash', more) }, { path: 'deploy.sh', text: 'export GOOGLE_GENAI_USE_VERTEXAI=true\nMODEL="${MODEL:-gemini-3.7-flash}"\n' }];
  assert.deepEqual(applied(files, 'hydrogen'), [files[0].text.replace('gemini-3.6-flash', 'gemini-4-hydrogen').replace('thinking_budget=2048', 'thinking_level="LOW"'), files[1].text.replace('gemini-3.7-flash', 'gemini-4-hydrogen')]);
  assert.match(applied(files, 'flash38')[0], /gemini-3\.8-flash[\s\S]*thinking_level="LOW"/);
  const js = [{ path: 'a.ts', text: "import { GoogleGenAI } from '@google/genai';\r\nconst ai = new GoogleGenAI({ vertexai: true, project, location });\r\nai.models.generateContent({\r\n  model: 'gemini-3.6-flash',\r\n  config: { thinkingConfig: { thinkingBudget: 20000 } },\r\n});\r\n" }];
  const [out] = applied(js, 'hydrogen');
  assert.match(out, /import \{ ThinkingLevel \} from '@google\/genai';\r\n/);
  assert.match(out, /thinkingLevel: ThinkingLevel\.HIGH/);
  assert.ok(!/[^\r]\n/.test(out), 'the line ends stay');
  assert.match(applied([{ path: 'a.ts', text: "import { vertex } from '@ai-sdk/google-vertex';\ngenerateText({ model: vertex('gemini-3.7-flash'), providerOptions: { google: { thinkingConfig: { thinkingLevel: 'minimal' } } } });\n" }], 'hydrogen')[0], /gemini-4-hydrogen[\s\S]*thinkingLevel: 'low'/);
  assert.deepEqual([-1, 0, 4096, 4097, 16384, 16385].map(levelFor), ['MEDIUM', 'LOW', 'LOW', 'MEDIUM', 'MEDIUM', 'HIGH']);
});

test('what a person has to decide is said with its reason', () => {
  const why = (path, text, way) => one(path, text, way).places.filter((p) => p.state === 'hand').map((p) => p.why);
  assert.deepEqual(why('a.py', `${CLOUD}LIMITS = {\n    "gemini-3.6-flash": 65536,\n}\n`), [WHY.list]);
  assert.deepEqual(why('a.py', `${CLOUD}MODELS = ["gemini-4-hydrogen", "gemini-3.6-flash"]\n`), [WHY.there]);
  const extra = CLOUD + call('gemini-3.6-flash', '    config={"frequency_penalty": 0.5, "candidate_count": 1},\n    cached_content=name,\n');
  assert.deepEqual(why('a.py', extra), [WHY.penalty, WHY.cache]);
  assert.deepEqual(why('a.py', extra, 'flash38'), [], 'gemini-3.8-flash still takes them');
  assert.deepEqual(why('a.py', CLOUD + call('gemini-3.6-flash', '    config={"candidate_count": 3},\n')), [WHY.candidates]);
  assert.deepEqual(why('a.py', CLOUD + call('gemini-3.6-flash', '    config=make(thinking_budget=tokens(8), x=1),\n')), []);
  assert.deepEqual(why('a.go', 'c := &genai.ClientConfig{Backend: genai.BackendVertexAI}\nm := "gemini-3.6-flash"\nt := &genai.ThinkingConfig{ThinkingBudget: genai.Ptr[int32](1024)}\n'), [WHY.budget]);
});

test('a setting of another model stays as it is', () => {
  const text = `${CLOUD}${call('gemini-2.5-flash', '    thinking_budget=1024,\n')}${'\n'.repeat(12)}${call('gemini-3.6-flash', '    thinking_budget=1024,\n')}`;
  const [out] = applied([{ path: 'a.py', text }], 'hydrogen');
  assert.equal(out.match(/thinking_budget=1024/g).length, 1);
  assert.equal(out.match(/thinking_level="LOW"/g).length, 1);
  assert.ok(out.indexOf('thinking_budget') < out.indexOf('thinking_level'));
});

test('the words: steps, test list, note, for both models and with nothing typed as a price', () => {
  const r = one('a.py', CLOUD + call());
  for (const way of WAYS) {
    const all = [...steps(way, r), ...testList(r, way).flat(), note(r, way, { what: 'a/b' }), JSON.stringify(byHand(way)), wayName(way)].join('\n');
    assert.doesNotMatch(all, /—|\$\d|undefined/);
  }
  assert.ok(steps('hydrogen', r).some((s) => s.includes('MEDIUM')), 'the new model thinks longer by itself');
  assert.equal(wayOk('nonsense'), 'hydrogen');
  assert.match(endsLine(r, Date.UTC(2027, 0, 1)), /stop answering on January 28, 2027/);
  assert.match(endsLine({ keyed: 2, unsure: 1, other: 0 }, Date.UTC(2027, 1, 1)), /stopped answering.*1 line.*2 more lines use an API key: they are not affected/);
  assert.equal(nameFor(guessLang('from google import genai\n')), 'gemini_example.py');
  assert.equal(nameFor(guessLang('const a = 1;')), 'gemini.js');
});

test('the page says first who is hit, and every place that names the models leads to it', () => {
  const html = read('public/gemini-flash-vertex/index.html');
  assert.match(html, /<h1[^>]*>gemini-3\.6-flash and gemini-3\.7-flash end on Google Cloud on January 28\. With an API key they go on\.<\/h1>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/scriptsold\.com\/gemini-flash-vertex\/">/);
  assert.doesNotMatch(html, /—|\$\s?\d|openai-tts/, 'no typed price');
  for (const [tag] of html.slice(html.indexOf('<main')).matchAll(/<(?:a|button|input|textarea)\b[^>]*>/g)) assert.match(tag, /title="/, tag);
  assert.match(read('public/gemini-flash-vertex/whole-fix.html'), /noindex[\s\S]*src="\/gemini-flash-vertex\/fix\.js"/);
  assert.match(read('public/gemini-flash-vertex/sitemap.xml'), /<loc>https:\/\/scriptsold\.com\/gemini-flash-vertex\/<\/loc>/);
  for (const m of ['3-6', '3-7']) assert.match(read(`public/calendar/vertex-gemini-${m}-flash/index.html`), /with an API key[\s\S]*https:\/\/scriptsold\.com\/gemini-flash-vertex\//);
  assert.match(read('public/scan/scan.js'), /'\/gemini-flash-vertex\/'/);
  assert.match(read('public/pricing.html'), /href="\/gemini-flash-vertex\/"/);
  const toml = read('wrangler.toml');
  assert.match(toml, /scriptsold\.com\/gemini-flash-vertex\*/);
  for (const p of ['api', 'fix']) assert.ok(toml.includes(`"/gemini-flash-vertex/${p}/*"`));
  for (const f of ['app.js', 'fix.js', 'view.js', 'kit.js', 'patch.js']) assert.ok(existsSync(new URL(`../public/gemini-flash-vertex/${f}`, import.meta.url)), f);
});
