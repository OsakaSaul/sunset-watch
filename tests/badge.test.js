import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeResult, badgeSvg, notCheckedSvg, resultSvg, COLORS, LABEL } from '../src/lib/badge.js';
import { handleBadge, validName } from '../src/api/badge.js';
import { scanTarball, LIMITS } from '../guard/lib/tar-scan.js';
import { loadData } from '../guard/lib/lookup.js';
import { scanText } from '../guard/lib/scan-core.js';
import { generatedLinksModule } from '../scripts/build-site.mjs';
import { handle } from '../src/worker.js';
import { makeTestCtx, ORIGIN } from './helpers/ctx.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const data = loadData();
const TODAY = '2026-12-02';
const DEAD_PY = 'import requests\nr = requests.get("https://nubela.co/proxycurl/api/v2/linkedin")\n';
const DEP_JS = 'const r = await fetch("https://customsearch.googleapis.com/customsearch/v1?q=a");\n';   // row 7189: Lusha v2 has ended

// ---- a tarball like GitHub's, built in memory ----
function header(name, size, type = '0') {
  const b = Buffer.alloc(512);
  b.write(name.slice(0, 100), 0, 'utf8');
  b.write('0000644\0', 100); b.write('0000000\0', 108); b.write('0000000\0', 116);
  b.write(`${size.toString(8).padStart(11, '0')}\0`, 124); b.write('00000000000\0', 136);
  b.write('        ', 148); b.write(type, 156); b.write('ustar\0', 257); b.write('00', 263);
  let sum = 0; for (const x of b) sum += x;
  b.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return b;
}
const pad = (buf) => Buffer.concat([buf, Buffer.alloc((512 - (buf.length % 512)) % 512)]);
function entry(name, content, { pax = false } = {}) {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
  const parts = [];
  let short = name;
  if (pax) {
    const rest = ` path=${name}\n`;
    let len = rest.length + 1;
    while (String(len).length + rest.length !== len) len = String(len).length + rest.length;
    const record = Buffer.from(`${len}${rest}`);
    parts.push(header('PaxHeader/x', record.length, 'x'), pad(record));
    short = 'short.txt';
  }
  parts.push(header(short, data.length), pad(data));
  return Buffer.concat(parts);
}
export function tarball(files, opts = {}) {
  const body = files.map(([p, c, o]) => entry(`repo-1a2b3c/${p}`, c, o || {}));
  const global = Buffer.concat([header('pax_global_header', 52, 'g'), pad(Buffer.from('52 comment=0123456789012345678901234567890123456789\n'))]);
  return gzipSync(Buffer.concat([global, header('repo-1a2b3c/', 0, '5'), ...body, Buffer.alloc(1024)]));
}
const asBody = (gz) => new Response(gz).body;
async function ctxWith(responder) {
  const t = await makeTestCtx({ start: `${TODAY}T10:00:00.000Z` });
  const calls = [];
  t.ctx.fetch = async (url, init) => { calls.push(String(url)); return responder(String(url), init); };
  return { ctx: t.ctx, calls };
}
const fakeCache = () => { const m = new Map(); return { m, match: async (k) => m.get(k.url)?.clone(), put: async (k, r) => { m.set(k.url, r); } }; };
const req = (p = '/badge/o/r.svg') => new Request(`${ORIGIN}${p}`);
const run = async (files, { cache = fakeCache(), owner = 'o', repo = 'r', served = false } = {}) => {
  const ig = files.find(([p]) => p === '.deadapiguardignore');
  const { ctx, calls } = await ctxWith((url) => (url.startsWith('https://raw.githubusercontent.com/') ? new Response(ig && served ? ig[1] : 'no', { status: ig && served ? 200 : 404 }) : new Response(tarball(files), { status: 200 })));
  const res = await handleBadge(ctx, req(), owner, repo, { cache });
  return { res, svg: await res.text(), calls, cache };
};
const title = (svg) => /<title>([^<]*)<\/title>/.exec(svg)[1];

test('the badge says "0 dead APIs" for a clean repository, in green, with the label "checked by Scriptsold"', async () => {
  const { res, svg, calls } = await run([['src/app.js', 'const express = require("express");\napp.get("/", (q, r) => r.send("ok"));\n'], ['README.md', '# hello\n']]);
  assert.equal(res.status, 200);
  assert.equal(title(svg), '0 dead APIs - checked by Scriptsold');
  assert.ok(svg.includes(`fill="${COLORS.ok}"`) && svg.includes('>0 dead APIs<') && svg.includes(`>${LABEL}<`));
  assert.deepEqual(calls, ['https://raw.githubusercontent.com/o/r/HEAD/.deadapiguardignore', 'https://codeload.github.com/o/r/tar.gz/HEAD'], 'the two addresses fetched, both on GitHub');
});

test('one dead call makes it red and counts services, not lines; deprecated ones are shown separately', async () => {
  const a = await run([['a.py', DEAD_PY], ['b.py', DEAD_PY.repeat(3)]]);
  assert.equal(title(a.svg), '1 dead API - checked by Scriptsold');
  assert.ok(a.svg.includes(`fill="${COLORS.bad}"`));
  const b = await run([['a.py', DEAD_PY], ['x.js', 'const r = await fetch("https://api.x.com/1.1/help/configuration.json");\n'], ['l.js', DEP_JS]]);
  assert.match(title(b.svg), /^2 dead APIs, 1 deprecated - checked by Scriptsold$/);
  const c = await run([['l.js', DEP_JS]]);
  assert.equal(title(c.svg), '0 dead, 1 deprecated - checked by Scriptsold');
  assert.ok(c.svg.includes(`fill="${COLORS.warn}"`));
});

test('the ignore file and the ignore mark are honoured, whichever comes first in the archive', async () => {
  const files = [['tests/fixtures/old.py', DEAD_PY], ['src/ok.py', 'print(1)\n'], ['.deadapiguardignore', '# fixtures name dead APIs on purpose\ntests/fixtures/\n']];
  assert.equal(title((await run(files)).svg), '0 dead APIs - checked by Scriptsold', 'ignore file after the fixtures');
  assert.equal(title((await run([files[2], files[0], files[1]])).svg), '0 dead APIs - checked by Scriptsold', 'ignore file first');
  assert.equal(title((await run([['a.py', 'import requests\nr = requests.get("https://nubela.co/proxycurl/api/v2/linkedin")  # dead-api-guard-ignore\n']])).svg), '0 dead APIs - checked by Scriptsold');
  assert.equal(title((await run([['tests/fixtures/old.py', DEAD_PY]])).svg), '1 dead API - checked by Scriptsold', 'without the file it counts');
});

test('skipped: node_modules, lock files, minified files, binaries, empty and oversized files', async () => {
  const { svg } = await run([['node_modules/x/index.js', DEAD_PY], ['package-lock.json', DEAD_PY], ['dist/app.min.js', DEAD_PY], ['logo.png', Buffer.concat([Buffer.from([0]), Buffer.from(DEAD_PY)])], ['empty.py', ''], ['big.py', `${DEAD_PY}${'#'.repeat(300000)}`], ['data/registry.json', DEAD_PY]]);
  assert.equal(title(svg), '0 dead APIs - checked by Scriptsold');
});

test('a long path carried by a tar extended header is read, and the ignore file applies to it', async () => {
  const long = `${'deep/'.repeat(30)}fixtures/old.py`;
  assert.ok(long.length > 100);
  const found = await run([[long, DEAD_PY, { pax: true }]]);
  assert.equal(title(found.svg), '1 dead API - checked by Scriptsold');
  const ignored = await run([[long, DEAD_PY, { pax: true }], ['.deadapiguardignore', 'deep/\n']]);
  assert.equal(title(ignored.svg), '0 dead APIs - checked by Scriptsold');
  const out = await scanTarball(asBody(tarball([[long, DEAD_PY, { pax: true }]])), data, { today: TODAY });
  assert.equal(out.findings[0].file, long);
});

test('a repository over a limit is "not checked", never "0 dead APIs"', async () => {
  const saved = { ...LIMITS };
  try {
    LIMITS.scannedBytes = 1000;
    const big = await run([['a.js', 'x'.repeat(2000)], ['b.py', DEAD_PY]]);
    assert.equal(title(big.svg), 'not checked - checked by Scriptsold (too large to check)');
    assert.ok(big.svg.includes(`fill="${COLORS.none}"`));
    Object.assign(LIMITS, saved);
    LIMITS.entries = 3;
    const many = await run([['1.js', 'a'], ['2.js', 'b'], ['3.js', 'c'], ['4.js', 'd']]);
    assert.match(title(many.svg), /^not checked/);
    Object.assign(LIMITS, saved);
    LIMITS.decompressedBytes = 5000;
    const inflated = await run([['a.js', 'y'.repeat(20000)]]);
    assert.match(title(inflated.svg), /^not checked/);
  } finally { Object.assign(LIMITS, saved); }
  const { ctx } = await ctxWith(() => new Response(tarball([['a.js', 'x']]), { status: 200, headers: { 'content-length': String(80 * 1024 * 1024) } }));
  assert.match(title(await (await handleBadge(ctx, req(), 'o', 'r2', { cache: fakeCache() })).text()), /^not checked.*too large/);
});

test('private, missing, unreachable and broken answers are "not checked" with the reason, and short-lived', async () => {
  const cases = [[404, 'not found or not public'], [403, 'not found or not public'], [451, 'not found or not public'], [500, 'could not be read']];
  for (const [status, why] of cases) {
    const { ctx } = await ctxWith(() => new Response('no', { status }));
    const res = await handleBadge(ctx, req(), 'o', `r${status}`, { cache: fakeCache() });
    assert.equal(title(await res.text()), `not checked - checked by Scriptsold (${why})`);
    assert.match(res.headers.get('cache-control'), /max-age=300/);
  }
  const { ctx: down } = await ctxWith(() => { throw new TypeError('fetch failed'); });
  assert.match(title(await (await handleBadge(down, req(), 'o', 'down', { cache: fakeCache() })).text()), /could not be read/);
  const { ctx: junk } = await ctxWith(() => new Response('this is not gzip', { status: 200 }));
  assert.match(title(await (await handleBadge(junk, req(), 'o', 'junk', { cache: fakeCache() })).text()), /could not be read/);
});

test('only well-formed GitHub names are fetched; anything else is a 404 image and nothing is requested', async () => {
  assert.ok(validName('OsakaSaul', 'sunset-watch') && validName('a', 'b.c_d-e') && validName('a-b', '.github'));
  for (const [o, r] of [['..', 'x'], ['a/b', 'x'], ['a', '..'], ['a', 'b/c'], ['-a', 'x'], ['a-', 'x'], ['a'.repeat(40), 'x'], ['a', 'x'.repeat(101)], ['a b', 'x'], ['a', ''], ['a', 'x?y=1'], ['a', 'x#y'], ['a%2f', 'x']]) {
    const { ctx, calls } = await ctxWith(() => new Response(tarball([['a', 'b']])));
    const res = await handleBadge(ctx, req(), o, r, { cache: fakeCache() });
    assert.equal(res.status, 404, `${o}/${r}`);
    assert.match(await res.text(), /not a GitHub repository name/);
    assert.deepEqual(calls, [], `${o}/${r}: nothing fetched`);
  }
});

test('the answer is an SVG image with a locked-down policy, cached for an hour, and a second request is served from the cache without fetching', async () => {
  const cache = fakeCache();
  const first = await run([['a.js', 'let x = 1;\n']], { cache, owner: 'Cached', repo: 'Repo' });
  assert.equal(first.res.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.equal(first.res.headers.get('cache-control'), 'public, max-age=3600, s-maxage=3600');
  assert.equal(first.res.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(first.res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(first.calls.length, 2);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(cache.m.has(`${ORIGIN}/badge/cached/repo.svg`), 'stored under a lower-case key');
  const { ctx, calls } = await ctxWith(() => { throw new Error('must not fetch'); });
  const second = await handleBadge(ctx, req('/badge/CACHED/REPO.svg'), 'CACHED', 'REPO', { cache });
  assert.equal(await second.text(), first.svg);
  assert.deepEqual(calls, []);
});

test('the image is flat and plain: no gradient, no image element, no script, well-formed, with an accessible name', () => {
  for (const svg of [resultSvg({ dead: 0, deprecated: 0 }), resultSvg({ dead: 3, deprecated: 1 }), notCheckedSvg('a & b <c>'), badgeSvg({ message: '1 dead API', color: COLORS.bad })]) {
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="20" role="img" aria-label="[^"]+">/);
    assert.ok(!/gradient|<image|<script|<style|filter|href=|onload/i.test(svg));
    assert.equal((svg.match(/<(\w+)/g) || []).length, (svg.match(/<\/\w+>|\/>/g) || []).length, 'balanced tags');
    assert.ok(!/&(?!amp;|lt;|gt;|quot;)/.test(svg), 'escaped');
  }
  assert.deepEqual(describeResult({ dead: 0, deprecated: 0 }), { message: '0 dead APIs', color: COLORS.ok });
  assert.equal(describeResult({ dead: 1, deprecated: 0 }).message, '1 dead API');
  assert.match(notCheckedSvg('a & b <c>'), /a &amp; b &lt;c&gt;/);
});

test('white text on every badge colour is 4.5:1 or better', () => {
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  for (const [name, hex] of Object.entries(COLORS)) assert.ok(1.05 / (lum(hex) + 0.05) >= 4.5, `${name} ${hex}`);
});

test('through the Worker: GET and HEAD of /badge/<owner>/<repo>.svg answer with the image; other methods and other shapes do not', async () => {
  const t = await makeTestCtx({ start: `${TODAY}T10:00:00.000Z` });
  t.ctx.fetch = async () => new Response(tarball([['a.js', 'let x;\n']]), { status: 200 });
  const get = await handle(t.ctx, new Request(`${ORIGIN}/badge/worker-owner/worker-repo.svg`));
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.match(await get.text(), /0 dead APIs/);
  const post = await handle(t.ctx, new Request(`${ORIGIN}/badge/worker-owner/worker-repo.svg`, { method: 'POST' }));
  assert.notEqual(post.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  for (const p of ['/badge/onlyone.svg', '/badge/a/b/c.svg', '/badge/a/b.png']) assert.notEqual((await handle(t.ctx, new Request(`${ORIGIN}${p}`))).headers.get('content-type'), 'image/svg+xml; charset=utf-8', p);
});

test('nothing about the request is written to the console, and the scan source makes no other request or disk write', async () => {
  const { spyConsole } = await import('./helpers/console-spy.js');
  const spy = spyConsole();
  try { await run([['a.py', DEAD_PY]], { owner: 'quiet-owner', repo: 'quiet-repo' }); } finally { spy.restore(); }
  assert.equal(spy.lines.length, 0);
  const src = ['src/api/badge.js', 'guard/lib/tar-scan.js', 'src/lib/badge.js'].map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
  assert.ok(!/writeFile|createWriteStream|console\./.test(src));
  assert.equal([...src.matchAll(/fetch\(/g)].length, 2, 'two fetch calls, to fixed GitHub addresses');
  assert.ok(src.includes('https://codeload.github.com/') && src.includes('https://raw.githubusercontent.com/'));
});

test('the prefilter never changes a result: every file of this repository scans the same with and without it', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && !/\.(png|ico)$/.test(f) && existsSync(join(root, f)));
  const key = (r) => r.map((f) => `${f.file}:${f.line}:${f.id}`).join('|');
  let compared = 0;
  for (const f of files) {
    const text = readFileSync(join(root, f), 'utf8');
    assert.equal(key(scanText(f, text, data, TODAY)), key(scanText(f, text, data, TODAY, { prefilter: false })), f);
    compared += 1;
  }
  assert.ok(compared > 150);
  // and on text built to hit every kind of entry
  const probes = ['import proxycurl', 'from proxycurl import Client', "require('clearbit')", 'bigquery_storage_v1beta1', 'scriptTagCreate(', 'GET https://api.lusha.com/v2/person', 'fetch("https://awis.amazonaws.com/api")', 'x = "customsearch.googleapis.com/customsearch/v1"', '"proxycurl": "^1.0.0"', 'static api access token', 'graphql-unstable', 'legacy Backstory API', 'deployments.json'];
  for (const p of probes) assert.equal(key(scanText('probe.js', p, data, TODAY)), key(scanText('probe.js', p, data, TODAY, { prefilter: false })), p);
  assert.ok(probes.filter((p) => scanText('probe.js', p, data, TODAY).length > 0).length >= 8, 'the probes do hit');
});
test('the generated links module is current', () => {
  assert.equal(readFileSync(join(root, 'src', 'generated', 'foxapis-links.js'), 'utf8'), generatedLinksModule(JSON.parse(readFileSync(join(root, 'data', 'foxapis-links.json'), 'utf8'))));
});

test('the Worker serves /badge/* itself, not from the static assets', () => {
  assert.match(readFileSync(join(root, 'wrangler.toml'), 'utf8'), /run_worker_first = \[[^\]]*"\/badge\/\*"/);
});

test('this repository scans clean with its own ignore file, so its badge reads 0 dead APIs, and the ignore file does not cover the code that does the work', async () => {
  const { scanFiles } = await import('../guard/lib/scan.js');
  const { resolve } = await import('node:path');
  assert.equal(resolve(process.cwd()), resolve(root), 'the tests run from the repository root');
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(join(root, f)) && !/\.png$/.test(f));
  const out = scanFiles(files, { cwd: root });
  assert.deepEqual(out.findings.map((f) => `${f.file}:${f.line}`), []);
  assert.ok(out.scanned > 40, 'real source files were scanned');
  const ignore = readFileSync(join(root, '.deadapiguardignore'), 'utf8');
  assert.ok(!/^(src|guard\/lib|guard\/cli\.js|guard\/mcp\.js|data|scripts)\/?$/m.test(ignore), 'the code that does the work is not ignored');
});

test('a scan that runs out of its CPU budget is "not checked", never a count of what it saw so far', async () => {
  let t = 0;
  const clock = () => (t += 40); // every file "costs" 40 ms
  const files = [['a.py', DEAD_PY], ['b.py', DEAD_PY], ['c.py', DEAD_PY], ['d.py', DEAD_PY], ['e.py', DEAD_PY]];
  const out = await scanTarball(asBody(tarball(files)), data, { today: TODAY, scanBudgetMs: 150, clock });
  assert.equal(out.partial, true);
  assert.equal(out.reason, 'time');
  const ok = await scanTarball(asBody(tarball(files.slice(0, 2))), data, { today: TODAY, scanBudgetMs: 150, clock: (() => { let x = 0; return () => (x += 40); })() });
  assert.equal(ok.partial, false);
  assert.equal(ok.dead, 1);
  const { DEFAULT_SCAN_MS } = await import('../guard/lib/tar-scan.js');
  assert.ok(DEFAULT_SCAN_MS > 0 && DEFAULT_SCAN_MS < 339, 'below the 339 ms at which a live request was stopped');
  assert.match((await import('node:fs')).readFileSync(join(root, 'src', 'api', 'badge.js'), 'utf8'), /out\.reason === 'time' \? 'too much to check in one request'/);
});

test('when the ignore file can be read first, ignored files are skipped unread; the result is the same either way', async () => {
  const files = [['docs/notes.py', DEAD_PY], ['tests/fixtures/old.py', DEAD_PY], ['src/new.py', 'print(1)\n'], ['.deadapiguardignore', 'docs/\ntests/\n']];
  const early = await scanTarball(asBody(tarball(files)), data, { today: TODAY, ignoreText: 'docs/\ntests/\n' });
  const late = await scanTarball(asBody(tarball(files)), data, { today: TODAY });
  assert.equal(early.dead, 0);
  assert.equal(late.dead, 0);
  assert.equal(early.scannedFiles, 1, 'only the file that is not ignored was read');
  assert.equal(late.scannedFiles, 3);
  const served = await run(files, { served: true });
  assert.equal(title(served.svg), '0 dead APIs - checked by Scriptsold');
});

test('files over 256 KB are skipped by the badge scan and counted; the hook still scans files up to 1 MB', async () => {
  const { MAX_BADGE_FILE } = await import('../guard/lib/tar-scan.js');
  const big = `${DEAD_PY}${'#'.repeat(MAX_BADGE_FILE)}`;
  const out = await scanTarball(asBody(tarball([['data/big.py', big], ['small.py', 'x = 1\n']])), data, { today: TODAY });
  assert.equal(out.skippedLarge, 1);
  assert.equal(out.scannedFiles, 1);
  assert.equal(scanText('data/big.py', big, data, TODAY).length, 1, 'the hook reads it');
});
