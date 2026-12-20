// Row 6046: public Bitbucket Cloud and Azure DevOps repositories, in the Scan page, saved projects (the weekly check), the
// MCP tool scan_repository and the CLI. A fake fetch answers: no test reaches another site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, deflateRawSync, inflateRawSync } from 'node:zlib';
import { parseRepoUrl, readRepo, blobUrl, treeUrl, shareUrl, projectTarget, repoLabel, hostName } from '../public/scan/repo.js';
import { parseRepoTarget, archiveUrl, ignoreFileUrl, repoWebUrl, scanPageUrl, repoHostName, isGitHubTarget } from '../src/lib/repo-host.js';
import { untar, unzip, tarFromFiles, archiveCommit } from '../cli/archive.js';
import { checkProject } from '../src/lib/project-check.js';
import { mcp } from '../src/api/mcp.js';
import { repoFiles } from '../src/api/repo-files.js';
import { createLimiter } from '../src/lib/limits.js';
import { remoteTarget, blobLink, repoKey, archiveUrl as cliArchiveUrl, io } from '../cli/remote.js';
import { main, parseArgs } from '../cli/scriptsold.js';
import { moreLink } from '../cli/core.js';
import { handle } from '../src/worker.js';
import { makeTestCtx, tokenFromText } from './helpers/ctx.js';
import { REGISTRY } from '../src/generated/registry.js';

const SHA = 'c'.repeat(40);
const FILES = {
  'package.json': '{"dependencies":{"request":"2.88.2"}}',
  'app/linkedin.js': "// call\nfetch('https://nubela.co/proxycurl/api/v2/linkedin?url=' + u)",
  'vendor/skip.js': "fetch('https://nubela.co/proxycurl/api/v2/linkedin')",
  '.deadapiguardignore': 'vendor/\n',
};
const enc = new TextEncoder();
const asFiles = (o) => Object.entries(o).map(([path, text]) => ({ path, data: enc.encode(text) }));
// Bitbucket's archive: a gzipped tar whose top folder is <ws>-<repo>-<12 hex>
const bbArchive = (files = FILES) => gzipSync(Buffer.from(tarFromFiles(asFiles(files), `ws-r-${SHA.slice(0, 12)}`)));
// Azure DevOps's archive: a zip, deflated, names without a top folder
function zip(files = FILES) {
  const locals = [];
  const central = [];
  let off = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path);
    const data = Buffer.from(text);
    const comp = deflateRawSync(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
const FAKE = { 'https://registry.npmjs.org/request/latest': { version: '2.88.2', deprecated: 'request has been deprecated' } };
const AZ = 'https://dev.azure.com/org/My%20Project/_apis/git/repositories/repo';

test('addresses: Bitbucket and Azure DevOps forms, stored targets, share links and line links on each host', () => {
  const bb = parseRepoUrl('https://bitbucket.org/ws/r');
  assert.deepEqual(bb, { host: 'bitbucket', path: 'ws/r', owner: 'ws', repo: 'r', ref: null });
  for (const u of ['git@bitbucket.org:ws/r.git', 'https://me@bitbucket.org/ws/r.git', 'bitbucket.org/ws/r/src/main/x.js']) assert.equal(projectTarget(parseRepoUrl(u)), 'bitbucket.org/ws/r', u);
  assert.equal(parseRepoUrl('bitbucket.org/ws/r/src/dev/').ref, 'dev');
  const az = parseRepoUrl('https://dev.azure.com/org/My%20Project/_git/repo?version=GBdev');
  assert.deepEqual(az, { host: 'azure', org: 'org', project: 'My Project', repo: 'repo', owner: 'org', path: 'org/My Project/repo', ref: 'dev' });
  for (const u of ['https://me@dev.azure.com/org/My%20Project/_git/repo', 'https://org.visualstudio.com/DefaultCollection/My%20Project/_git/repo', 'git@ssh.dev.azure.com:v3/org/My%20Project/repo']) assert.equal(projectTarget(parseRepoUrl(u)), 'dev.azure.com/org/My%20Project/_git/repo', u);
  assert.equal(projectTarget(parseRepoUrl('dev.azure.com/org/_git/repo')), 'dev.azure.com/org/repo/_git/repo', 'no project: the repository named like its project');
  for (const bad of ['https://bitbucket.org/ws', 'https://bitbucket.org/../r', 'https://dev.azure.com/org/p', 'https://dev.azure.com/org/p/_git/', 'https://dev.azure.com/o_rg!/p/_git/r', 'https://dev.azure.com/org/p%2F..%2Fx/_git/r']) assert.equal(parseRepoUrl(bad), null, bad);
  const b = { ...bb, sha: SHA };
  assert.equal(blobUrl(b, 'a b/c.js', 7), `https://bitbucket.org/ws/r/src/${SHA}/a%20b/c.js#lines-7`);
  assert.equal(treeUrl(b), `https://bitbucket.org/ws/r/src/${SHA}/`);
  assert.equal(shareUrl(b), '/scan/?repo=bitbucket.org%2Fws%2Fr');
  assert.equal(hostName(b), 'Bitbucket');
  assert.equal(repoLabel(b), 'ws/r');
  const a = { ...az, sha: SHA };
  assert.equal(blobUrl(a, 'src/x.py', 12), `https://dev.azure.com/org/My%20Project/_git/repo?path=%2Fsrc%2Fx.py&version=GC${SHA}&line=12&lineEnd=13&lineStartColumn=1&lineEndColumn=1&lineStyle=plain&_a=contents`);
  assert.equal(shareUrl(a), '/scan/?repo=dev.azure.com%2Forg%2FMy%2520Project%2F_git%2Frepo');
  assert.deepEqual(parseRepoUrl(decodeURIComponent(shareUrl(a).split('repo=')[1])), { ...az, ref: null }, 'the share link reads back');
  assert.equal(hostName(a), 'Azure DevOps');
});

test('server targets: archive, ignore file, web and scan page addresses; only GitHub targets get Fix-it', () => {
  const bb = parseRepoTarget('https://bitbucket.org/ws/r');
  assert.equal(bb, 'bitbucket.org/ws/r');
  assert.equal(archiveUrl(bb), 'https://bitbucket.org/ws/r/get/HEAD.tar.gz');
  assert.equal(ignoreFileUrl(bb), 'https://bitbucket.org/ws/r/raw/HEAD/.deadapiguardignore');
  assert.equal(repoWebUrl(bb), 'https://bitbucket.org/ws/r');
  assert.equal(scanPageUrl(bb), 'https://scriptsold.com/scan/?repo=bitbucket.org%2Fws%2Fr');
  assert.equal(repoHostName(bb), 'Bitbucket');
  const az = parseRepoTarget('https://dev.azure.com/org/My%20Project/_git/repo');
  assert.equal(az, 'dev.azure.com/org/My%20Project/_git/repo');
  assert.equal(archiveUrl(az), `${AZ}/items?path=%2F&%24format=zip&download=true&api-version=7.1`);
  assert.equal(repoWebUrl(az), 'https://dev.azure.com/org/My%20Project/_git/repo');
  assert.equal(repoHostName(az), 'Azure DevOps');
  assert.ok(isGitHubTarget('o/r') && !isGitHubTarget(bb) && !isGitHubTarget(az) && !isGitHubTarget('gitlab.com/g/p'));
});

test('archives: zip -> files -> tar and back; the commit from the pax comment or the top folder', async () => {
  const z = await unzip(new Uint8Array(zip()), (b) => inflateRawSync(b));
  assert.deepEqual(z.files.map((f) => f.path).sort(), Object.keys(FILES).sort());
  const back = untar(tarFromFiles(z.files, 'top'));
  assert.equal(new TextDecoder().decode(back.files.find((f) => f.path === 'app/linkedin.js').data), FILES['app/linkedin.js']);
  const long = `${'d/'.repeat(80)}x.js`;
  assert.equal(untar(tarFromFiles([{ path: long, data: enc.encode('1') }])).files[0].path, long, 'a GNU long name over 100 bytes');
  assert.equal(archiveCommit({ top: `ws-r-${SHA.slice(0, 12)}`, comment: null }), SHA.slice(0, 12));
  assert.equal(archiveCommit({ top: 'x', comment: SHA }), SHA);
  const skip = await unzip(new Uint8Array(zip()), (b) => inflateRawSync(b), { keep: (p) => !p.startsWith('vendor/') });
  assert.equal(skip.skipped, 1);
  await assert.rejects(unzip(new Uint8Array(10), (b) => b), /not a zip/);
});

// The browser's Azure DevOps reader against a fake dev.azure.com
function azureWin(calls, { visibility = 'public', redirect = false, slowOnce = false } = {}) {
  let slowed = false;
  return {
    setTimeout: (f) => f(),
    fetch: async (url, init) => {
      const u = String(url);
      calls.push(u);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'manual', 'a sign-in redirect is never followed');
      if (redirect) return new Response('', { status: 302, headers: { location: 'https://login' } });
      if (slowOnce && !slowed) { slowed = true; return new Response('', { status: 429, headers: { 'retry-after': '1' } }); }
      if (u === `${AZ}?api-version=7.1`) return Response.json({ name: 'repo', defaultBranch: 'refs/heads/main', project: { name: 'My Project', visibility } });
      if (u.startsWith(`${AZ}/commits?`)) return Response.json({ value: [{ commitId: SHA, committer: { date: '2026-12-01T00:00:00Z' } }] });
      if (u.startsWith(`${AZ}/items?scopePath=`)) return Response.json({ value: [{ gitObjectType: 'tree', path: '/' }, ...Object.keys(FILES).map((p) => ({ gitObjectType: 'blob', path: `/${p}` }))] });
      const m = /\/items\?path=([^&]+)&versionDescriptor\.version=c+&/.exec(u);
      // Azure DevOps answers a file's metadata as JSON unless the content is asked for
      if (m) return new Response(init.headers.accept === 'application/octet-stream' && u.includes('%24format=octetStream') ? FILES[decodeURIComponent(m[1]).slice(1)] : '{"objectId":"x"}');
      return new Response('', { status: 404 });
    },
  };
}

test('scan page, Azure DevOps: read in the browser from its API at one commit; waits once on 429; not public refused', async () => {
  const calls = [];
  const r = await readRepo(azureWin(calls, { slowOnce: true }), parseRepoUrl('https://dev.azure.com/org/My%20Project/_git/repo'));
  assert.equal(r.host, 'azure');
  assert.equal(r.sha, SHA);
  assert.equal(r.ref, 'main');
  assert.equal(r.pushedAt, '2026-12-01');
  assert.deepEqual(r.code.map((c) => c.path), ['app/linkedin.js'], 'vendor/ is not read');
  assert.deepEqual(r.manifests.map((c) => c.path), ['package.json']);
  assert.ok(calls.every((c) => c.startsWith('https://dev.azure.com/org/My%20Project/_apis/git/repositories/repo')), calls.join('\n'));
  assert.equal(calls[0], calls[1], 'the slowed request was asked again once');
  await assert.rejects(readRepo(azureWin([], { redirect: true }), parseRepoUrl('dev.azure.com/org/My%20Project/_git/repo')), /No public repository at that address on Azure DevOps/);
  await assert.rejects(readRepo(azureWin([], { visibility: 'private' }), parseRepoUrl('dev.azure.com/org/My%20Project/_git/repo')), /not public/);
});

test('scan page, Bitbucket: read through /scan/api/repo-files on scriptsold.com, which reads the archive in memory', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  const calls = [];
  t.ctx.fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init.redirect, 'manual');
    return String(url) === 'https://bitbucket.org/ws/r/get/HEAD.tar.gz' ? new Response(bbArchive()) : new Response('', { status: 404 });
  };
  t.ctx.repoFilesLimiter = createLimiter({ max: 2, windowMs: 3600 * 1000 });
  const ask = (q, ip = '203.0.113.9') => handle(t.ctx, new Request(`https://scriptsold.com/scan/api/repo-files?${q}`, { headers: { 'cf-connecting-ip': ip } }));
  const res = await ask('repo=bitbucket.org%2Fws%2Fr');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const j = await res.json();
  assert.equal(j.sha, SHA.slice(0, 12));
  assert.deepEqual(j.code.map((c) => c.path), ['app/linkedin.js']);
  assert.equal(j.code[0].text, FILES['app/linkedin.js']);
  assert.deepEqual(calls, ['https://bitbucket.org/ws/r/get/HEAD.tar.gz']);
  // The page's reader uses it, same origin
  const win = { fetch: async (u) => { assert.ok(String(u).startsWith('/scan/api/repo-files?repo=bitbucket.org%2Fws%2Fr')); return new Response(JSON.stringify(j)); } };
  const r = await readRepo(win, parseRepoUrl('https://bitbucket.org/ws/r'));
  assert.equal(r.files, 2);
  assert.equal(blobUrl(r, 'app/linkedin.js', 2), `https://bitbucket.org/ws/r/src/${SHA.slice(0, 12)}/app/linkedin.js#lines-2`);
  assert.equal((await ask('repo=github.com%2Fo%2Fr')).status, 400, 'Bitbucket only');
  const missing = await ask('repo=bitbucket.org%2Fws%2Fgone');
  assert.equal(missing.status, 404);
  assert.match((await missing.json()).error, /No public repository at that address on Bitbucket/);
  assert.equal((await ask('repo=bitbucket.org%2Fws%2Fr')).status, 429, 'the third in an hour from one network');
  assert.equal((await ask('repo=bitbucket.org%2Fws%2Fr', '203.0.113.10')).status, 200, 'another network is not affected');
});

test('repo-files waits once when Bitbucket says slow down, then gives a sentence', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  let n = 0;
  t.ctx.fetch = async () => { n += 1; return new Response('', { status: 429, headers: { 'retry-after': '1' } }); };
  const res = await repoFiles(t.ctx, new Request('https://scriptsold.com/scan/api/repo-files?repo=bitbucket.org%2Fws%2Fr', { headers: { 'cf-connecting-ip': '198.51.100.1' } }));
  assert.equal(n, 2);
  assert.equal(res.status, 429);
  assert.match((await res.json()).error, /slowing down/);
});

function hostFetch(calls) {
  return async (url, init = {}) => {
    const u = String(url);
    calls.push(u);
    if (u === 'https://bitbucket.org/ws/r/get/HEAD.tar.gz') return new Response(bbArchive());
    if (u === 'https://bitbucket.org/ws/r/raw/HEAD/.deadapiguardignore') return new Response(FILES['.deadapiguardignore']);
    if (u === `${AZ}/items?path=%2F&%24format=zip&download=true&api-version=7.1`) { assert.equal(init.redirect, 'manual'); return new Response(zip()); }
    if (u === `${AZ}/items?path=%2F.deadapiguardignore&api-version=7.1`) return new Response(FILES['.deadapiguardignore']);
    if (u.startsWith('https://dev.azure.com/org/private/')) return new Response('', { status: 302, headers: { location: 'https://login' } });
    if (FAKE[u]) return new Response(JSON.stringify(FAKE[u]));
    return new Response('{}', { status: 404 });
  };
}

test('saved project check: Bitbucket tar.gz and Azure DevOps zip are read in memory; the dead API with its place; private refused', async () => {
  for (const target of ['bitbucket.org/ws/r', 'dev.azure.com/org/My%20Project/_git/repo']) {
    const t = await makeTestCtx({ registry: REGISTRY });
    const calls = [];
    t.ctx.fetch = hostFetch(calls);
    const r = await checkProject(t.ctx, { kind: 'repo', target, inputs_json: '{}' }, null);
    assert.ok(r.result, `${target}: ${r.error}`);
    const api = r.result.items.find((i) => i.kind === 'api');
    assert.ok(api, `${target}: the Proxycurl call is found`);
    assert.equal(api.where, 'app/linkedin.js:2');
    assert.ok(!JSON.stringify(r.result).includes('vendor/skip.js'), 'the ignore file applies');
    assert.equal(r.result.items.find((i) => i.name === 'request').status, 'deprecated');
  }
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.fetch = hostFetch([]);
  assert.match((await checkProject(t.ctx, { kind: 'repo', target: 'dev.azure.com/org/private/_git/r', inputs_json: '{}' }, null)).error, /not found or not public/);
});

const post = (body) => new Request('https://scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.8' }, body: JSON.stringify(body) });
test('mcp scan_repository: Bitbucket and Azure DevOps addresses in, the dead API with file and line out', async () => {
  for (const [url, repo] of [['https://bitbucket.org/ws/r', 'https://bitbucket.org/ws/r'], ['https://dev.azure.com/org/My%20Project/_git/repo', 'https://dev.azure.com/org/My%20Project/_git/repo']]) {
    const t = await makeTestCtx({ registry: REGISTRY });
    t.ctx.fetch = hostFetch([]);
    const j = await (await mcp(t.ctx, post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scan_repository', arguments: { url } } }))).json();
    assert.ok(!j.result.isError, j.result.content[0].text);
    const out = JSON.parse(j.result.content[0].text);
    assert.equal(out.repository, repo);
    assert.equal(out.apis[0].found_in, 'app/linkedin.js:2');
    assert.match(out.scan_page, /^https:\/\/scriptsold\.com\/scan\/\?repo=/);
  }
});

test('projects: a Bitbucket and an Azure DevOps repository are saved; Fix-it is refused for them with a plain sentence', async () => {
  const t = await makeTestCtx({ registry: REGISTRY });
  const sesFetch = t.ctx.fetch;
  t.ctx.fetch = async (url, init) => (/bitbucket\.org|dev\.azure\.com|registry\.npmjs|endoflife/.test(String(url)) ? hostFetch([])(url, init) : sesFetch(url, init));
  const req = (path, { method = 'POST', body, cookie } = {}) => new Request(`https://scriptsold.com${path}`, { method, headers: { 'cf-connecting-ip': '203.0.113.11', origin: 'https://scriptsold.com', ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  assert.equal((await handle(t.ctx, req('/projects/api/signin', { body: { email: 'bb@example.com' } }))).status, 202);
  await t.flush();
  const text = t.ses.last().body.Content.Simple.Body.Text.Data;
  const token = tokenFromText(text, 'https://scriptsold.com/projects/#confirm=');
  const c = await handle(t.ctx, req('/projects/api/confirm', { body: { token } }));
  const cookie = c.headers.get('set-cookie').split(';')[0];
  const ids = [];
  for (const [address, target] of [['https://bitbucket.org/ws/r', 'bitbucket.org/ws/r'], ['https://dev.azure.com/org/My%20Project/_git/repo', 'dev.azure.com/org/My%20Project/_git/repo']]) {
    const r = await handle(t.ctx, req('/projects/api/projects', { body: { kind: 'repo', target: address }, cookie }));
    const j = await r.json();
    assert.ok(r.ok, JSON.stringify(j));
    assert.equal(j.project.target, target);
    ids.push(j.project.id);
  }
  await t.flush();
  t.ctx.env.FIXIT_ENABLED = '1';
  const f = await handle(t.ctx, req(`/projects/api/projects/${ids[0]}/fixit`, { body: { on: true }, cookie }));
  assert.equal(f.status, 400);
  assert.equal((await f.json()).error, 'Fix-it opens pull requests on GitHub only. A Bitbucket repository is checked and watched, without Fix-it.');
  const g = await handle(t.ctx, req(`/projects/api/projects/${ids[1]}/fixit`, { body: { on: true }, cookie }));
  assert.equal((await g.json()).error, 'Fix-it opens pull requests on GitHub only. An Azure DevOps repository is checked and watched, without Fix-it.');
});

test('cli: Bitbucket and Azure DevOps addresses are remote; archives read in memory; links to the commit on each host', async () => {
  assert.equal(remoteTarget('bitbucket/x'), null, 'a local folder stays a folder');
  assert.equal(remoteTarget('https://bitbucket.org/ws/r').host, 'bitbucket');
  assert.equal(remoteTarget('git@ssh.dev.azure.com:v3/org/My%20Project/repo').host, 'azure');
  assert.equal(cliArchiveUrl(remoteTarget('bitbucket.org/ws/r/src/dev/')), 'https://bitbucket.org/ws/r/get/dev.tar.gz');
  assert.equal(blobLink(remoteTarget('bitbucket.org/ws/r'), 'abc')('a.js', 3), 'https://bitbucket.org/ws/r/src/abc/a.js#lines-3');
  assert.equal(repoKey(remoteTarget('https://dev.azure.com/org/My%20Project/_git/repo')), 'dev.azure.com/org/My%20Project/_git/repo');
  assert.equal(moreLink('bitbucket.org/ws/r'), 'https://scriptsold.com/scan/?repo=bitbucket.org%2Fws%2Fr');
  assert.equal(moreLink('dev.azure.com/org/My%20Project/_git/repo'), 'https://scriptsold.com/scan/?repo=dev.azure.com%2Forg%2FMy%2520Project%2F_git%2Frepo');
  const real = io.get;
  const calls = [];
  io.get = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u === 'https://bitbucket.org/ws/r/get/HEAD.tar.gz') return { status: 200, headers: {}, body: bbArchive() };
    if (u === `${AZ}?api-version=7.1`) return { status: 200, headers: {}, body: Buffer.from(JSON.stringify({ defaultBranch: 'refs/heads/main' })) };
    if (u.startsWith(`${AZ}/commits?searchCriteria.itemVersion.version=main&`)) return { status: 200, headers: {}, body: Buffer.from(JSON.stringify({ value: [{ commitId: SHA }] })) };
    if (u === `${AZ}/items?path=%2F&%24format=zip&download=true&versionDescriptor.version=${SHA}&versionDescriptor.versionType=commit&api-version=7.1`) return { status: 200, headers: {}, body: zip() };
    if (u.startsWith('https://dev.azure.com/org/private/')) return { status: 302, headers: { location: 'https://login' }, body: Buffer.alloc(0) };
    return { status: 404, headers: {}, body: Buffer.alloc(0) };
  };
  try {
    for (const [addr, link] of [['https://bitbucket.org/ws/r', `https://bitbucket.org/ws/r/src/${SHA.slice(0, 12)}/app/linkedin.js#lines-2`], ['https://dev.azure.com/org/My%20Project/_git/repo', `https://dev.azure.com/org/My%20Project/_git/repo?path=%2Fapp%2Flinkedin.js&version=GC${SHA}&line=2&lineEnd=3&lineStartColumn=1&lineEndColumn=1&lineStyle=plain&_a=contents`]]) {
      const j = [];
      assert.equal(await main(['scan', addr, '--offline', '--json'], (s) => j.push(s)), 1, 'an ended API fails the build');
      const api = JSON.parse(j.join('\n')).findings.find((f) => f.kind === 'api');
      assert.equal(api.file, 'app/linkedin.js');
      assert.equal(api.line, 2);
      assert.ok(!JSON.parse(j.join('\n')).findings.some((f) => String(f.file).startsWith('vendor/')), 'the ignore file applies');
      assert.ok(blobLink(remoteTarget(addr), addr.includes('bitbucket') ? SHA.slice(0, 12) : SHA)('app/linkedin.js', 2) === link);
    }
    const msg = [];
    assert.equal(await main(['scan', 'https://dev.azure.com/org/private/_git/r', '--offline'], (s) => msg.push(s)), 2);
    assert.match(msg.join('\n'), /not found or not public/);
  } finally { io.get = real; }
  assert.ok(calls.every((c) => c.startsWith('https://bitbucket.org/') || c.startsWith('https://dev.azure.com/')), calls.join('\n'));
});

test('cli on Bitbucket Pipelines and Azure Pipelines: --repo defaults to the built repository', () => {
  const keep = { ...process.env };
  try {
    for (const k of ['GITHUB_REPOSITORY', 'GITLAB_CI', 'GITHUB_ACTIONS']) delete process.env[k];
    Object.assign(process.env, { BITBUCKET_REPO_FULL_NAME: 'ws/r', BITBUCKET_COMMIT: SHA });
    assert.equal(parseArgs(['scan']).repo, 'bitbucket.org/ws/r');
    delete process.env.BITBUCKET_REPO_FULL_NAME;
    Object.assign(process.env, { TF_BUILD: 'True', BUILD_REPOSITORY_PROVIDER: 'TfsGit', BUILD_REPOSITORY_URI: 'https://org@dev.azure.com/org/My%20Project/_git/repo' });
    assert.equal(parseArgs(['scan']).repo, 'dev.azure.com/org/My%20Project/_git/repo');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
    Object.assign(process.env, keep);
  }
});
