// Row 6032: public GitLab projects. Saved projects (the weekly check), the MCP tool scan_repository and the CLI read a
// GitLab project's archive the same way as a GitHub one. A fake fetch answers: no test reaches another site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, gunzipSync } from 'node:zlib';
const require_gunzip = (b) => gunzipSync(b);
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRepoTarget, archiveUrl, ignoreFileUrl, repoWebUrl, scanPageUrl, isGitLabTarget } from '../src/lib/repo-host.js';
import { checkProject } from '../src/lib/project-check.js';
import { mcp, repoRisk } from '../src/api/mcp.js';
import { untar, remoteTarget, blobLink, repoKey, archiveUrl as cliArchiveUrl, io } from '../cli/remote.js';
import { main } from '../cli/scriptsold.js';
import { moreLink } from '../cli/core.js';
import { makeTestCtx } from './helpers/ctx.js';
import { REGISTRY } from '../src/generated/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');

// A small ustar archive, top folder like GitLab's (<project>-<branch>-<sha>/), optionally with a pax path record.
function tar(files, top = `p-main-${'a'.repeat(40)}`) {
  const header = (name, size, type = '0') => {
    const b = Buffer.alloc(512);
    b.write(name.slice(0, 100), 0);
    b.write('0000644\0', 100); b.write('0000000\0', 108); b.write('0000000\0', 116);
    b.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
    b.write('00000000000\0', 136); b.write('        ', 148); b.write(type, 156); b.write('ustar\0', 257); b.write('00', 263);
    let sum = 0; for (const x of b) sum += x;
    b.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    return b;
  };
  const pad = (buf) => Buffer.concat([buf, Buffer.alloc((512 - (buf.length % 512)) % 512)]);
  const parts = [header(`${top}/`, 0, '5')];
  for (const [path, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const full = `${top}/${path}`;
    if (full.length > 100) {
      const rec = `path=${full}\n`;
      let len = rec.length + 3; len = rec.length + String(len).length + 1;
      const pax = Buffer.from(`${len} ${rec}`);
      parts.push(header('PaxHeader', pax.length, 'x'), pad(pax));
    }
    parts.push(header(full, data.length), pad(data));
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
}

const LONG = `src/${'deep/'.repeat(25)}client.py`;
const FILES = {
  'package.json': '{"dependencies":{"request":"2.88.2"}}',
  'app/linkedin.js': "fetch('https://nubela.co/proxycurl/api/v2/linkedin?url=' + u)",
  [LONG]: "requests.get('https://nubela.co/proxycurl/api/v2/linkedin')",
  'vendor/skip.js': "fetch('https://nubela.co/proxycurl/api/v2/linkedin')",
  '.deadapiguardignore': 'vendor/\n',
};
const FAKE = {
  'https://registry.npmjs.org/request/latest': { version: '2.88.2', deprecated: 'request has been deprecated' },
};

function fakeFetch(calls, { archive = tar(FILES), status = 200 } = {}) {
  return async (url) => {
    const u = String(url);
    calls.push(u);
    if (u === 'https://gitlab.com/api/v4/projects/g%2Fsub%2Fp/repository/archive.tar.gz') return new Response(status === 200 ? archive : '', { status });
    if (u === 'https://gitlab.com/g/sub/p/-/raw/HEAD/.deadapiguardignore') return new Response(FILES['.deadapiguardignore']);
    if (FAKE[u]) return new Response(JSON.stringify(FAKE[u]));
    return new Response('{}', { status: 404 });
  };
}

test('gitlab target: addresses saved as gitlab.com/<path>; links and archive on gitlab.com; GitHub unchanged', () => {
  assert.equal(parseRepoTarget('https://gitlab.com/g/sub/p'), 'gitlab.com/g/sub/p');
  assert.equal(parseRepoTarget('gitlab.com/g/sub/p/-/tree/main/'), 'gitlab.com/g/sub/p');
  assert.equal(parseRepoTarget('git@gitlab.com:g/p.git'), 'gitlab.com/g/p');
  assert.equal(parseRepoTarget('https://github.com/o/r'), 'o/r');
  assert.equal(parseRepoTarget('o/r'), 'o/r');
  for (const bad of ['https://gitlab.com/g', 'https://gitlab.example.com/g/p', 'https://codeberg.org/a/b', 'gitlab.com/g/..', '']) assert.equal(parseRepoTarget(bad), null, bad);
  const t = 'gitlab.com/g/sub/p';
  assert.ok(isGitLabTarget(t) && !isGitLabTarget('o/r'));
  assert.equal(archiveUrl(t), 'https://gitlab.com/api/v4/projects/g%2Fsub%2Fp/repository/archive.tar.gz');
  assert.equal(ignoreFileUrl(t), 'https://gitlab.com/g/sub/p/-/raw/HEAD/.deadapiguardignore');
  assert.equal(repoWebUrl(t), 'https://gitlab.com/g/sub/p');
  assert.equal(scanPageUrl(t), 'https://scriptsold.com/scan/?repo=gitlab.com%2Fg%2Fsub%2Fp');
  assert.equal(archiveUrl('o/r'), 'https://codeload.github.com/o/r/tar.gz/HEAD');
});

test('gitlab project check: the archive is read from GitLab, the ignore file applies, the dead API is found with its place', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  const calls = [];
  t.ctx.fetch = fakeFetch(calls);
  const r = await checkProject(t.ctx, { kind: 'repo', target: 'gitlab.com/g/sub/p', inputs_json: '{}' }, null);
  assert.ok(r.result, JSON.stringify(r.error));
  const api = r.result.items.find((i) => i.kind === 'api');
  assert.ok(api, 'the Proxycurl call is found');
  assert.equal(api.status, 'ended');
  assert.match(api.where, /^(app\/linkedin\.js|src\/(deep\/)+client\.py)/);
  assert.ok(!JSON.stringify(r.result).includes('vendor/skip.js'), 'the ignored folder is not read');
  assert.equal(r.result.items.find((i) => i.name === 'request').status, 'deprecated');
  assert.ok(calls.every((c) => c.startsWith('https://gitlab.com/') || c.startsWith('https://registry.npmjs.org/') || c.startsWith('https://endoflife.date/')), calls.join('\n'));
  const missing = await makeTestCtx({ registry: REGISTRY });
  missing.ctx.fetch = fakeFetch([], { status: 404 });
  assert.match((await checkProject(missing.ctx, { kind: 'repo', target: 'gitlab.com/g/sub/p', inputs_json: '{}' }, null)).error, /not found or not public/);
});

const ASSETS = { fetch: async (r) => { let p = new URL(r.url).pathname; if (p.endsWith('/')) p += 'index.html'; const f = join(root, 'public', p); return existsSync(f) ? new Response(readFileSync(f)) : new Response('no', { status: 404 }); } };
const post = (body) => new Request('https://scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' }, body: JSON.stringify(body) });
async function call(ctx, args) {
  const j = await (await mcp(ctx, post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scan_repository', arguments: args } }))).json();
  return j.result;
}

test('mcp scan_repository: a GitLab project in, the dead API with its file and line, the deprecated package and a score out', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.env.ASSETS = ASSETS;
  t.ctx.fetch = fakeFetch([]);
  const r = await call(t.ctx, { url: 'https://gitlab.com/g/sub/p' });
  assert.ok(!r.isError, r.content[0].text);
  const out = JSON.parse(r.content[0].text);
  assert.equal(out.repository, 'https://gitlab.com/g/sub/p');
  assert.equal(out.scan_page, 'https://scriptsold.com/scan/?repo=gitlab.com%2Fg%2Fsub%2Fp');
  assert.equal(out.apis[0].status, 'ended');
  assert.match(out.apis[0].found_in, /:\d+$/);
  assert.deepEqual(out.packages_flagged.map((p) => [p.name, p.status]), [['request', 'deprecated']]);
  assert.ok(out.risk_score.score < 100 && out.risk_score.fix_first[0].rule === 'api-ended');
  // Row 6041: each finding carries its upgrade estimate, and the answer the total.
  assert.equal(out.apis[0].upgrade_estimate.verdict, 'Upgrade now');
  assert.ok(['small', 'medium', 'large'].includes(out.apis[0].upgrade_estimate.effort));
  assert.ok(out.apis[0].upgrade_estimate.files_touched.length >= 1);
  assert.match(out.packages_flagged[0].upgrade_estimate.verdict, /^Can wait/);
  assert.match(out.upgrade_estimate_total, /^Estimated work in all/);
  const bad = await call(t.ctx, { url: 'https://codeberg.org/a/b' });
  assert.ok(bad.isError && /GitHub, GitLab, Bitbucket or Azure DevOps repository/.test(bad.content[0].text));
  assert.deepEqual(repoRisk([]), { score: 100, points: 0, lines: [] });
});

test('mcp scan_repository: 30 repository scans an hour per network address', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.env.ASSETS = ASSETS;
  t.ctx.fetch = fakeFetch([], { status: 404 });
  let last;
  for (let i = 0; i < 31; i += 1) last = await call(t.ctx, { url: 'https://gitlab.com/g/sub/p' });
  assert.match(last.content[0].text, /30 repository scans an hour/);
});

test('cli remote: addresses only for github.com and gitlab.com; untar reads pax paths and drops the top folder', () => {
  assert.equal(remoteTarget('a/b'), null, 'a local folder stays a folder');
  assert.equal(remoteTarget('./gitlab.com/x'), null);
  assert.deepEqual(remoteTarget('https://gitlab.com/g/sub/p'), { host: 'gitlab', path: 'g/sub/p', owner: 'g', repo: 'p', ref: null });
  assert.equal(remoteTarget('https://github.com/o/r').host, 'github');
  assert.equal(cliArchiveUrl(remoteTarget('https://gitlab.com/g/p/-/tree/dev')), 'https://gitlab.com/api/v4/projects/g%2Fp/repository/archive.tar.gz?sha=dev');
  assert.equal(cliArchiveUrl(remoteTarget('https://github.com/o/r')), 'https://codeload.github.com/o/r/tar.gz/HEAD');
  assert.equal(blobLink(remoteTarget('gitlab.com/g/p'), 'abc')('a b.js', 3), 'https://gitlab.com/g/p/-/blob/abc/a%20b.js#L3');
  assert.equal(blobLink(remoteTarget('github.com/o/r'), 'abc')('x.js', 3), 'https://github.com/o/r/blob/abc/x.js#L3');
  assert.equal(repoKey(remoteTarget('gitlab.com/g/p')), 'gitlab.com/g/p');
  assert.equal(moreLink('gitlab.com/g/sub/p'), 'https://scriptsold.com/scan/?repo=gitlab.com%2Fg%2Fsub%2Fp');
  assert.equal(moreLink('o/r'), 'https://scriptsold.com/repo/o/r');
  const { files, top } = untar(require_gunzip(tar(FILES)));
  assert.equal(top, `p-main-${'a'.repeat(40)}`);
  assert.deepEqual(files.map((f) => f.path).sort(), Object.keys(FILES).sort());
  assert.equal(files.find((f) => f.path === LONG).data.toString(), FILES[LONG]);
});



test('cli scan <gitlab address>: the archive is read in memory and findings link to the commit on GitLab', async () => {
  const real = io.get;
  const calls = [];
  io.get = async (url, { headers }) => {
    calls.push(String(url));
    assert.ok(!Object.keys(headers).some((h) => /^sec-fetch/i.test(h)), 'no sec-fetch header (GitLab answers 406)');
    return String(url) === 'https://gitlab.com/api/v4/projects/g%2Fsub%2Fp/repository/archive.tar.gz' ? { status: 200, headers: {}, body: tar(FILES) } : { status: 404, headers: {}, body: Buffer.alloc(0) };
  };
  const out = [];
  let code;
  try { code = await main(['scan', 'https://gitlab.com/g/sub/p', '--offline', '--json'], (s) => out.push(s)); } finally { io.get = real; }
  assert.deepEqual(calls, ['https://gitlab.com/api/v4/projects/g%2Fsub%2Fp/repository/archive.tar.gz']);
  const j = JSON.parse(out.join('\n'));
  const api = j.findings.find((f) => f.kind === 'api');
  assert.ok(api, out.join('\n'));
  assert.equal(api.more, 'https://scriptsold.com/scan/?repo=gitlab.com%2Fg%2Fsub%2Fp');
  assert.ok(!j.findings.some((f) => String(f.file).startsWith('vendor/')), 'the ignore file in the archive applies');
  assert.equal(code, 1, 'an ended API fails the build');
  io.get = async () => ({ status: 404, headers: {}, body: Buffer.alloc(0) });
  const msg = [];
  try { assert.equal(await main(['scan', 'https://gitlab.com/g/private', '--offline'], (s) => msg.push(s)), 2); } finally { io.get = real; }
  assert.match(msg.join('\n'), /not found or not public/);
});
