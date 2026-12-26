// Row 6823: checks docs/plugin/plugin against what OpenAI's upload page accepted for our earlier plugins, and writes the
// zip to dist-plugin/ (not in git). Nothing is sent anywhere.
//   node scripts/build-chatgpt-plugin.mjs
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { deflateRawSync, crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = path.join(ROOT, 'docs', 'plugin', 'plugin');

export function problems(plugin, mcp, files) {
  const out = [];
  const need = (ok, text) => { if (!ok) out.push(text); };
  const ext = plugin.extensions['com.openai'];
  const ui = ext.interface;
  need(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(plugin.name), 'name: small letters, digits and hyphens');
  need(/^\d+\.\d+\.\d+$/.test(plugin.version), 'version: x.y.z');
  need(ui.displayName.length <= 30, 'displayName: 30 characters at most');
  need(ui.shortDescription.length <= 30, `shortDescription: 30 characters at most (${ui.shortDescription.length})`);
  need(!/\b(mcp|plugin)\b/i.test(ui.displayName), 'displayName: without "MCP" or "plugin"');
  need(ui.defaultPrompt.length <= 3 && ui.defaultPrompt.every((p) => p.length <= 128), 'defaultPrompt: 3 at most, 128 characters each');
  for (const k of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) need(/^https:\/\//.test(ui[k] || ''), `${k}: https address`);
  for (const k of ['logo', 'composerIcon']) need(files.includes(String(ui[k]).replace(/^\.\//, '')), `${k}: file is missing`);
  const t = ext.review.test_cases;
  need(t.positive.length === 5 && t.negative.length === 3, 'test cases: 5 positive and 3 negative');
  need(ext.review.commerce === false, 'commerce: false');
  need(!/[$€]\s?\d|\bper month\b|\ba month\b/i.test(JSON.stringify(plugin)), 'no prices anywhere in the package');
  const servers = Object.values(mcp.mcpServers);
  need(servers.length === 1 && servers[0].type === 'streamable-http' && /^https:\/\//.test(servers[0].url), 'mcp.json: one streamable-http server');
  return out;
}

function listFiles(dir, base = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name), `${base}${e.name}/`) : [`${base}${e.name}`])).sort();
}

export function zip(entries) {
  const parts = []; const central = []; let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name); const body = deflateRawSync(data);
    const h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x0800, 2); h.writeUInt16LE(8, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(0x5b21, 8);
    h.writeUInt32LE(crc32(data), 10); h.writeUInt32LE(body.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), h, n, body);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), h, tail, n]));
    offset += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

export function readPackage() {
  const files = listFiles(SRC);
  const json = (f) => JSON.parse(readFileSync(path.join(SRC, f), 'utf8'));
  return { files, plugin: json('plugin.json'), mcp: json('mcp.json') };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, plugin, mcp } = readPackage();
  const bad = problems(plugin, mcp, files);
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
  const out = path.join(ROOT, 'dist-plugin', `scriptsold-${plugin.name}-${plugin.version}.zip`);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, zip(files.map((name) => ({ name: `plugin/${name}`, data: readFileSync(path.join(SRC, name)) }))));
  console.log(`${out}\n${files.join('\n')}`);
}
