import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assemble, manifest, pack } from '../scripts/pack-guard.mjs';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const readme = readFileSync(join(root, 'guard', 'README.md'), 'utf8');
const files = (dir, base = dir, out = []) => { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) files(p, base, out); else out.push(relative(base, p).replace(/\\/g, '/')); } return out; };

test('the package is assembled from the repository: the registry in it is byte for byte the repository registry, and there is no second one', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'dag-pkg-')), 'pkg');
  assemble(dir);
  const list = files(dir);
  assert.equal(readFileSync(join(dir, 'data', 'registry.json'), 'utf8'), readFileSync(join(root, 'data', 'registry.json'), 'utf8'));
  assert.equal(readFileSync(join(dir, 'data', 'foxapis-links.json'), 'utf8'), readFileSync(join(root, 'data', 'foxapis-links.json'), 'utf8'));
  assert.deepEqual(list.filter((f) => /registry/i.test(f)).sort(), ['data/registry.json', 'src/lib/browser-registry.js', 'src/lib/registry.js']);
  assert.ok(!list.some((f) => /\.json$/.test(f) && /registry/i.test(f) && f !== 'data/registry.json'));
  // the repository keeps no copy of the registry inside the guard source
  assert.ok(!files(join(root, 'guard')).some((f) => /registry.*\.json$/i.test(f)));
});

test('the package has no dependencies, one bin that exists, the files the guard imports, and no tests or secrets files', () => {
  const m = manifest();
  assert.equal(m.name, 'dead-api-guard');
  assert.equal(m.dependencies, undefined);
  assert.equal(m.devDependencies, undefined);
  assert.equal(m.scripts, undefined, 'no install scripts');
  const dir = join(mkdtempSync(join(tmpdir(), 'dag-pkg-')), 'pkg');
  assemble(dir);
  assert.ok(existsSync(join(dir, m.bin['dead-api-guard'])));
  // every relative import in the packed guard resolves to a packed file
  for (const f of files(dir).filter((x) => x.endsWith('.js'))) {
    const text = readFileSync(join(dir, f), 'utf8');
    for (const imp of text.matchAll(/from '(\.[^']+)'/g)) assert.ok(existsSync(join(dir, f, '..', imp[1])), `${f} imports ${imp[1]}`);
  }
  assert.ok(!files(dir).some((f) => /^tests\/|\.env|\.pem|\.indexnow/.test(f)));
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /^# dead-api-guard/);
});

test('the README opens with the pitch and gives install steps for Claude Code, Cursor, Kiro and VS Code in each tool\'s own format', () => {
  assert.match(readme, /^# dead-api-guard\n\n\*\*Stop your AI from writing code against dead APIs\.\*\*/);
  for (const h of ['### Claude Code', '### Cursor', '### Kiro', '### VS Code']) assert.ok(readme.includes(h), h);
  assert.ok(readme.includes('claude mcp add dead-api-guard -- npx -y github:OsakaSaul/sunset-watch mcp'));
  const blocks = [...readme.matchAll(/### (Cursor|Kiro|VS Code)[\s\S]*?```json\n([\s\S]*?)```/g)].map((m) => [m[1], JSON.parse(m[2])]);
  assert.deepEqual(blocks.map((b) => b[0]), ['Cursor', 'Kiro', 'VS Code']);
  for (const [tool, json] of blocks) {
    const server = (tool === 'VS Code' ? json.servers : json.mcpServers)['dead-api-guard'];
    assert.equal(server.command, 'npx', tool);
    assert.deepEqual(server.args, ['-y', 'github:OsakaSaul/sunset-watch', 'mcp'], tool);
    if (tool === 'VS Code') assert.equal(server.type, 'stdio');
  }
  assert.match(readme, /\.cursor\/mcp\.json/);
  assert.match(readme, /\.kiro\/settings\/mcp\.json/);
  assert.match(readme, /\.vscode\/mcp\.json/);
  assert.match(readme, /npx -y github:OsakaSaul\/sunset-watch init --strict/);
  assert.ok(!/npm publish|npm login|npx -y dead-api-guard|npx dead-api-guard/.test(readme), 'no step needs npm: it installs from GitHub');
});

test('README copy: sourced from official notices, no model or data-vendor names, no performance claims, no emoji', () => {
  assert.match(readme, /sourced from official notices/);
  assert.ok(!/\b(openai|anthropic|gpt|gemini|llm|similarweb|semrush|zoominfo)\b/i.test(readme));
  assert.ok(!/\b(fast|faster|blazing|instant|\d+\s?ms)\b/i.test(readme));
  assert.ok(!/\p{Extended_Pictographic}/u.test(readme));
});

test('packed with npm and run through npx: check answers, and the tarball holds exactly what was assembled', { timeout: 240000 }, () => {
  const { tarball } = pack(join(mkdtempSync(join(tmpdir(), 'dag-out-')), 'dist'));
  const spec = `--package=${tarball.replace(/\\/g, '/')}`;
  const r = spawnSync('npx', ['--yes', spec, 'dead-api-guard', 'check', 'https://nubela.co/proxycurl/api/v2/linkedin'], { encoding: 'utf8', shell: true, cwd: tmpdir() });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^DEAD: Proxycurl is dead: it ended on 2025-07-04\./);
  assert.match(r.stdout, /https:\/\/foxapis\.com\/api\/research\/enrich_person\//);
  // tar runs beside the tarball with its bare name: GNU tar (Git for Windows) reads "C:\..." as a remote host and lists nothing.
  const listing = spawnSync('tar', ['-tzf', basename(tarball)], { encoding: 'utf8', cwd: dirname(tarball) }).stdout.split(/\r?\n/).filter(Boolean).map((l) => l.replace(/^package\//, '')).sort();
  assert.deepEqual(listing, [...manifest().files.flatMap((f) => (f === 'guard' ? files(join(root, 'guard')).filter((x) => !/README\.md$/.test(x)).map((x) => `guard/${x}`) : [f])), 'package.json'].sort());
});
