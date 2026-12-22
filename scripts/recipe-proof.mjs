// Row 6226 part 2: runs every fix recipe's fixtures (recipes/recipes.mjs) and records tried / passed / failed in
// data/fix-recipe-results.json. A fixture PASSES when the after code passes its own check and the before code shows the
// problem (fails), except where the old call still works for existing accounts (beforeExpected: 'legacy'): then only
// the after code is the proof and the record says so. "Worked on N of M projects" is read from this file only.
// Usage (Node 22; Edge, Python 3.12+ and PHP 8 installed): node scripts/recipe-proof.mjs [--only <recipe-id>]
// Library files come from cdnjs (cached under recipes/.cache); the retired APIs answer from a local stand-in in the
// providers' documented formats (no live account, no key, no cost).
import http from 'node:http';
import { spawnSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RECIPES } from '../recipes/recipes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(root, 'recipes', '.cache');
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PY = process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
// Python fixtures run in a clean virtual environment without pip or setuptools: the state of a fresh Python 3.12+
// install or image. (setuptools ships a distutils stand-in that would hide the removal.)
function cleanPython() {
  const venv = join(CACHE, 'venv');
  const exe = process.platform === 'win32' ? join(venv, 'Scripts', 'python.exe') : join(venv, 'bin', 'python');
  if (!existsSync(exe)) spawnSync(PY, ['-m', 'venv', '--without-pip', venv], { stdio: 'ignore' });
  return existsSync(exe) ? exe : PY;
}
const PHP = process.env.PHP || 'php';
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;

async function cached(url) {
  const f = join(CACHE, url.replace(/[^a-z0-9.]+/gi, '_'));
  if (!existsSync(f)) { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); writeFileSync(f, Buffer.from(await r.arrayBuffer())); }
  return readFileSync(f);
}
async function writeFiles(dir, files = {}) {
  for (const [name, src] of Object.entries(files)) writeFileSync(join(dir, name), typeof src === 'string' ? await cached(src) : src.inline);
}
// the fixture's temporary folder is replaced by its file name, so no local path is recorded
const verdict = (text) => { const t = String(text || '').replace(/[A-Za-z]:[\\/][^\s:]*?[\\/]recipe-\w+-\w+[\\/]/g, '').replace(/\/(?:tmp|var)[^\s:]*?\/recipe-\w+-\w+\//g, '').trim(); const last = t.split(/\r?\n/).filter(Boolean).pop() || ''; return { ok: /^PASS\b/.test(last), detail: (last || t || 'no output').slice(0, 200) }; };

// ---------- the local stand-ins (documented formats) ----------
const RETIRED = { openai: /^(text|code)-/, anthropic: /^claude-(2|instant)/, vertex: /gemini-1\.(0|5)/ };
function standin(req, res, body) {
  const u = new URL(req.url, 'http://x');
  const send = (code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
  const j = (() => { try { return JSON.parse(body || '{}'); } catch { return Object.fromEntries(new URLSearchParams(body)); } })();
  // OpenAI: retired models answer 404 model_not_found (platform.openai.com/docs/deprecations)
  if (u.pathname === '/v1/completions' || u.pathname === '/v1/chat/completions') {
    if (RETIRED.openai.test(j.model || '')) return send(404, { error: { message: `The model \`${j.model}\` has been deprecated.`, type: 'invalid_request_error', code: 'model_not_found' } });
    if (u.pathname === '/v1/chat/completions' && Array.isArray(j.messages)) return send(200, { object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'Hi!' }, finish_reason: 'stop' }] });
    return send(400, { error: { message: 'bad request', type: 'invalid_request_error' } });
  }
  // Anthropic: retired models answer 404 not_found_error; Messages needs max_tokens
  if (u.pathname === '/v1/complete' || u.pathname === '/v1/messages') {
    if (RETIRED.anthropic.test(j.model || '')) return send(404, { type: 'error', error: { type: 'not_found_error', message: `model: ${j.model}` } });
    if (u.pathname === '/v1/messages' && j.max_tokens && Array.isArray(j.messages)) return send(200, { type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Hi!' }], stop_reason: 'end_turn' });
    return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: Field required' } });
  }
  // Vertex AI: a retired publisher model answers 404 NOT_FOUND
  const vm = /\/publishers\/google\/models\/([^:]+):generateContent$/.exec(u.pathname);
  if (vm) {
    if (RETIRED.vertex.test(vm[1])) return send(404, { error: { code: 404, message: `Publisher Model \`projects/p/locations/us-central1/publishers/google/models/${vm[1]}\` was not found or your project does not have access to it.`, status: 'NOT_FOUND' } });
    return send(200, { candidates: [{ content: { role: 'model', parts: [{ text: 'Hi!' }] }, finishReason: 'STOP' }] });
  }
  // Facebook Graph: a call to an unavailable version runs on the oldest available one; the facebook-api-version header says which (developers.facebook.com/docs/graph-api/guides/versioning)
  const fb = /^\/v(\d+)\.0\/me$/.exec(u.pathname);
  if (fb) { const v = Math.max(Number(fb[1]), 21); return send(200, { id: '10000', name: 'Test User' }, { 'facebook-api-version': `v${v}.0` }); }
  // Stripe: Charges cannot do bank authentication, so a card that requires it is declined (authentication_required);
  // a PaymentIntent with that card goes to requires_action (docs.stripe.com/testing)
  if (u.pathname === '/v1/charges') {
    if (/threeDSecure|authenticationRequired/i.test(j.source || '')) return send(402, { error: { type: 'card_error', code: 'card_declined', decline_code: 'authentication_required', message: 'Your card was declined. This transaction requires authentication.' } });
    return send(200, { object: 'charge', status: 'succeeded' });
  }
  if (u.pathname === '/v1/payment_intents') return send(200, { object: 'payment_intent', status: /authenticationRequired/i.test(j.payment_method || '') ? 'requires_action' : 'succeeded' });
  // Twilio Verify (twilio.com/docs/verify/api)
  if (/^\/v2\/Services\/VA\w+\/Verifications$/.test(u.pathname)) return send(201, { status: 'pending', to: j.To, channel: j.Channel });
  if (/^\/v2\/Services\/VA\w+\/VerificationCheck$/.test(u.pathname)) return send(200, { status: j.Code === '123456' ? 'approved' : 'pending', valid: j.Code === '123456' });
  if (u.pathname.startsWith('/protected/json/')) return send(200, { success: true, message: 'SMS token was sent' });
  return send(404, { error: 'unknown' });
}

async function withServer(handler, fn) {
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => handler(req, res, b)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try { return await fn(`http://127.0.0.1:${srv.address().port}`); } finally { srv.close(); }
}

// ---------- the runners ----------
async function runBrowser(html) {
  return withServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); }, (base) => new Promise((resolve) => {
    const profile = mkdtempSync(join(tmpdir(), 'recipe-edge-'));
    const child = spawn(EDGE, ['--headless', '--disable-gpu', `--user-data-dir=${profile}`, '--virtual-time-budget=8000', '--dump-dom', `${base}/`], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    const t = setTimeout(() => child.kill(), 45000);
    child.on('close', () => { clearTimeout(t); setTimeout(() => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }), 500); const m = /<pre id="result">([\s\S]*?)<\/pre>/.exec(out); resolve(verdict(m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : 'FAIL no result in the page')); });
  }));
}
async function runCode(kind, fx, variant) {
  const v = fx[variant];
  const dir = mkdtempSync(join(tmpdir(), `recipe-${kind}-`));
  await writeFiles(dir, v.files);
  const ext = kind === 'python' ? 'py' : kind === 'php' ? 'php' : fx.ext || 'cjs';
  const file = join(dir, `main.${ext}`);
  writeFileSync(file, v.code);
  const cmd = kind === 'python' ? [cleanPython(), [file]] : kind === 'php' ? [PHP, [file]] : [process.execPath, [...(fx.flags || []), file]];
  const r = spawnSync(cmd[0], cmd[1], { cwd: dir, encoding: 'utf8', timeout: 60000 });
  rmSync(dir, { recursive: true, force: true });
  const said = (r.stdout || '').split(/\r?\n/).filter((l) => /^(PASS|FAIL)\b/.test(l)).pop();
  if (r.status === 0 && said) return verdict(said);
  if (said && /^FAIL/.test(said)) return verdict(said);
  // no FAIL line of its own: report the error the runtime gave (first line naming an error, else the last line)
  const err = (r.stderr || r.error?.message || '').split(/\r?\n/).filter(Boolean);
  const named = err.filter((l) => /^(\[?\w+\]?\s*)?\w*(Error|Exception|Warning)\b|Fatal error/.test(l.trim()));
  return verdict(`FAIL exit ${r.status}: ${(named.pop() || err.slice(-1)[0] || '').trim()}`);
}
async function runStandin(fx, variant) {
  return withServer(standin, async (base) => {
    let said = 'FAIL no output';
    const out = (s) => { said = s; };
    try { await new Function('BASE', 'out', 'fetch', 'btoa', `return (async () => { ${fx[variant].code} })();`)(base, out, fetch, btoa); } catch (e) { said = `FAIL error: ${e.message}`; }
    return verdict(said);
  });
}
// src/generated/fix-recipes.js: what the packs, the page and Fix-it read (the recipes without their fixtures, and each
// recipe's recorded result). A RegExp in "applies" is kept as its source text.
export function generatedModule(recipes, results) {
  const pub = recipes.map(({ fixtures, applies, ...r }) => ({ ...r, applies: Object.fromEntries(Object.entries(applies || {}).map(([k, v]) => [k, v instanceof RegExp ? { re: v.source } : v])), proven_on: fixtures.map((f) => ({ project: f.project, kind: f.kind })) }));
  const res = Object.fromEntries(Object.entries(results.recipes || {}).map(([id, x]) => [id, { tried: x.tried, passed: x.passed, failed: x.failed, standin: x.projects.some((p) => p.standin), legacy: x.projects.some((p) => p.legacy) }]));
  return `// Generated by scripts/recipe-proof.mjs from recipes/recipes.mjs and its run (data/fix-recipe-results.json). Do not edit.\nexport const RECIPES = ${JSON.stringify(pub, null, 1)};\nexport const RECIPE_RESULTS = ${JSON.stringify({ checked_at: results.checked_at, runtimes: results.runtimes, recipes: res }, null, 1)};\n`;
}
function writeGenerated(results) { writeFileSync(join(root, 'src', 'generated', 'fix-recipes.js'), generatedModule(RECIPES, results)); }
const runOne = (fx, variant) => (fx.kind === 'browser' ? runBrowser(fx[variant]) : fx.kind === 'standin' ? runStandin(fx, variant) : runCode(fx.kind, fx, variant));

if (/recipe-proof\.mjs$/.test(process.argv[1] || '')) await main();
async function main() {
mkdirSync(CACHE, { recursive: true });
const versions = {
  node: process.version,
  python: `${(spawnSync(PY, ['--version'], { encoding: 'utf8' }).stdout || '').trim() || 'not found'} (clean virtual environment, no setuptools)`,
  php: ((spawnSync(PHP, ['-v'], { encoding: 'utf8' }).stdout || '').split('\n')[0] || 'not found').replace(/\s*\(.*$/, ''),
  browser: existsSync(EDGE) ? 'Microsoft Edge (headless)' : 'not found',
};
const out = existsSync(join(root, 'data', 'fix-recipe-results.json')) ? JSON.parse(readFileSync(join(root, 'data', 'fix-recipe-results.json'), 'utf8')) : { recipes: {} };
out.about = 'Row 6226: tried / passed / failed per fix recipe, written by scripts/recipe-proof.mjs. A project passes when the recipe\'s after code passes the project\'s own check and the before code shows the problem (for an old call that still works for existing accounts, the after code alone, marked legacy). Stand-in = a local server in the provider\'s documented formats, no live account.';
out.checked_at = new Date().toISOString();
out.runtimes = versions;
for (const r of RECIPES) {
  if (only && r.id !== only) continue;
  const projects = [];
  for (const fx of r.fixtures) {
    const before = fx.beforeExpected === 'legacy' && !fx.before ? null : await runOne(fx, 'before');
    const after = await runOne(fx, 'after');
    const legacy = fx.beforeExpected === 'legacy' && before && before.ok;
    const passed = after.ok && (legacy || (before && !before.ok));
    projects.push({ project: fx.project, kind: fx.kind, standin: fx.kind === 'standin', before, after, legacy: Boolean(legacy), result: passed ? 'passed' : 'failed', note: fx.note || '' });
    console.log(`${passed ? 'PASSED' : 'FAILED'}  ${r.id}  | before: ${before ? before.detail : '-'} | after: ${after.detail}`);
  }
  out.recipes[r.id] = { title: r.title, tried: projects.length, passed: projects.filter((p) => p.result === 'passed').length, failed: projects.filter((p) => p.result === 'failed').length, projects };
}
writeFileSync(join(root, 'data', 'fix-recipe-results.json'), `${JSON.stringify(out, null, 1)}\n`);
writeGenerated(out);
const all = Object.values(out.recipes);
console.log(`\n${all.length} recipes, ${all.reduce((s, x) => s + x.tried, 0)} projects tried, ${all.reduce((s, x) => s + x.passed, 0)} passed, ${all.reduce((s, x) => s + x.failed, 0)} failed. ${JSON.stringify(versions)}`);
}
