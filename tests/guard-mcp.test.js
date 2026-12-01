import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, TOOL, VERSION } from '../guard/mcp.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const call = (text) => handle(rpc('tools/call', { name: 'check_api', arguments: { url_or_sdk_call: text } }));

test('initialize answers with the server name, the version and the tools capability, and echoes a supported protocol version', () => {
  const r = handle(rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } }));
  assert.equal(r.id, 1);
  assert.equal(r.result.protocolVersion, '2024-11-05');
  assert.deepEqual(r.result.serverInfo, { name: 'dead-api-guard', version: VERSION });
  assert.deepEqual(r.result.capabilities, { tools: {} });
  assert.equal(handle(rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-06-18');
});

test('tools/list has exactly one tool, check_api, with one required string argument and a read-only mark', () => {
  const { tools } = handle(rpc('tools/list')).result;
  assert.equal(tools.length, 1);
  assert.equal(tools[0], TOOL);
  assert.equal(tools[0].name, 'check_api');
  assert.deepEqual(Object.keys(tools[0].inputSchema.properties), ['url_or_sdk_call']);
  assert.deepEqual(tools[0].inputSchema.required, ['url_or_sdk_call']);
  assert.equal(tools[0].inputSchema.additionalProperties, false);
  assert.equal(tools[0].annotations.readOnlyHint, true);
  assert.match(tools[0].description, /unlisted/);
});

test('tools/call returns text and structured content: status, date, notice, replacement with a foxapis.com link', () => {
  const r = call('https://nubela.co/proxycurl/api/v2/linkedin').result;
  assert.equal(r.isError, false);
  assert.match(r.content[0].text, /^DEAD: Proxycurl is dead/);
  assert.match(r.content[0].text, /https:\/\/foxapis\.com\/api\/research\/enrich_person\//);
  const m = r.structuredContent.matches[0];
  assert.deepEqual([r.structuredContent.status, m.shutdown_date, m.notice.url], ['dead', '2025-07-04', 'https://nubela.co/blog/goodbye-proxycurl/']);
  assert.ok(m.replacement.foxapis.endpoints[0].link.startsWith('https://foxapis.com/'));
  const un = call('https://api.example.com/x').result;
  assert.equal(un.structuredContent.status, 'unlisted');
  assert.match(un.content[0].text, /^UNLISTED/);
});

test('bad arguments are a tool error with a plain sentence; an unknown tool and an unknown method are JSON-RPC errors', () => {
  for (const args of [{}, { url_or_sdk_call: 5 }, { url_or_sdk_call: '  ' }, undefined]) {
    const r = handle(rpc('tools/call', { name: 'check_api', arguments: args })).result;
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /must be a non-empty string/);
  }
  assert.equal(handle(rpc('tools/call', { name: 'other', arguments: {} })).error.code, -32602);
  assert.equal(handle(rpc('nope')).error.code, -32601);
  assert.equal(handle({ jsonrpc: '1.0', id: 1, method: 'x' }).error.code, -32600);
  assert.equal(handle(null).error.code, -32600);
});

test('notifications and ping: no reply to a notification, an empty result to ping', () => {
  assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: {} }), null);
  assert.deepEqual(handle(rpc('ping')).result, {});
});

test('a spawned server speaks line-delimited JSON-RPC over stdio, survives bad input, and exits when stdin closes', async () => {
  const child = spawn('node', [join(root, 'guard', 'cli.js'), 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const secret = 'SECRET-INPUT-MARKER-4821';
  child.stdin.write(`${JSON.stringify(rpc('initialize', { protocolVersion: '2025-03-26' }, 1))}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  child.stdin.write('this is not json\n');
  child.stdin.write(`${JSON.stringify(rpc('tools/list', undefined, 2))}\n`);
  child.stdin.write(`${JSON.stringify(rpc('tools/call', { name: 'check_api', arguments: { url_or_sdk_call: `fetch("https://api.lusha.com/v2/person") // ${secret}` } }, 3))}\n`);
  child.stdin.end();
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0);
  const replies = out.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(replies.map((r) => r.id), [1, null, 2, 3]);
  assert.equal(replies[0].result.protocolVersion, '2025-03-26');
  assert.equal(replies[1].error.code, -32700);
  assert.equal(replies[2].result.tools[0].name, 'check_api');
  assert.equal(replies[3].result.structuredContent.matches[0].id, 'lusha-person-v2');
  assert.ok(!out.includes(secret), 'the input is not echoed back');
  assert.equal(err, '', 'nothing is logged');
});

test('the server code makes no network request and writes no file', () => {
  const files = ['guard/mcp.js', 'guard/lib/lookup.js', 'guard/lib/format.js'].map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
  assert.ok(!/\bfetch\s*\(|node:https?|node:net|node:dns|XMLHttpRequest|WebSocket/.test(files));
  assert.ok(!/writeFile|appendFile|createWriteStream|console\.(log|error|warn)/.test(files));
});
