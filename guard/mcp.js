// The MCP server: JSON-RPC 2.0, one message per line, over stdin and stdout. One tool, check_api. It makes no network
// request and writes nothing to disk. The text it was asked about is never logged.
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { checkApi, loadData, MAX_INPUT } from './lib/lookup.js';
import { formatResult } from './lib/format.js';
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
export const TOOL = {
  name: 'check_api',
  title: 'Check an API against announced shutdowns',
  description: 'Checks a URL, an SDK call, a code snippet, an import line, a package name or a service name against the registry of announced API shutdowns. Returns status (dead, deprecated or unlisted), the shutdown date, the link to the notice, and the replacement, with a FoxAPIs link where an equivalent exists. "unlisted" means no shutdown is on record, not that the API is live. Call it before writing code that uses a third-party API.',
  inputSchema: {
    type: 'object',
    properties: { url_or_sdk_call: { type: 'string', description: 'A URL, an SDK call, a code line, an import, a package name or a service name.', maxLength: MAX_INPUT } },
    required: ['url_or_sdk_call'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
// One incoming message -> the reply, or null when none is due (a notification).
export function handle(message, data = undefined) {
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return fail(message && message.id !== undefined ? message.id : null, -32600, 'Invalid request');
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;
  switch (method) {
    case 'initialize': {
      const wanted = params && params.protocolVersion;
      return ok(id, { protocolVersion: SUPPORTED.includes(wanted) ? wanted : SUPPORTED[0], capabilities: { tools: {} }, serverInfo: { name: 'dead-api-guard', version: VERSION }, instructions: 'Call check_api before writing code that calls a third-party API, and again for any URL or SDK call you are about to suggest.' });
    }
    case 'ping': return isNotification ? null : ok(id, {});
    case 'tools/list': return ok(id, { tools: [TOOL] });
    case 'tools/call': {
      if (!params || params.name !== 'check_api') return fail(id, -32602, 'Unknown tool. The only tool is check_api.');
      const input = params.arguments && params.arguments.url_or_sdk_call;
      if (typeof input !== 'string' || !input.trim()) return ok(id, { isError: true, content: [{ type: 'text', text: 'url_or_sdk_call must be a non-empty string: a URL, an SDK call, a code line, an import, a package name or a service name.' }] });
      const result = checkApi(input, data || loadData());
      return ok(id, { content: [{ type: 'text', text: formatResult(result) }], structuredContent: result, isError: false });
    }
    default:
      if (method.startsWith('notifications/') || isNotification) return null;
      return fail(id, -32601, 'Method not found');
  }
}
export function serve(input = process.stdin, output = process.stdout) {
  const rl = createInterface({ input, crlfDelay: Infinity });
  const send = (m) => output.write(`${JSON.stringify(m)}\n`);
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { send(fail(null, -32700, 'Parse error')); return; }
    const reply = Array.isArray(msg) ? msg.map((m) => handle(m)).filter(Boolean) : handle(msg);
    if (Array.isArray(reply) ? reply.length : reply) send(reply);
  });
  return new Promise((resolve) => rl.on('close', resolve));
}
