// Row 6823: the ten real prompts of the ChatGPT and Codex plugin, each answered by a model twice: without the plugin
// and with it (the live address as a remote tool, the way ChatGPT and Codex use it). Writes docs/plugin/prompt-runs.json.
//   node scripts/plugin-prompts.mjs            all ten (about $0.30); stops at PLUGIN_TEST_USD (default 0.80)
//   node scripts/plugin-prompts.mjs 3 8        only these
//   node scripts/plugin-prompts.mjs cases      the eight review cases of the package, once each, with the plugin
// PLUGIN_TEST_PROVIDER=openai asks an OpenAI model; the default is anthropic (the OpenAI account had no credits on 2026-12-26).
// The key is read from the MentionFox env file into memory and never printed.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OPENAI = process.env.PLUGIN_TEST_PROVIDER === 'openai';
const MODEL = OPENAI ? 'gpt-6.1-terra' : 'claude-sonnet-5-6';
const PRICE = OPENAI ? { in: 1 / 1e6, out: 5 / 1e6 } : { in: 2 / 1e6, out: 10 / 1e6 };
const KEY_NAME = OPENAI ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY';
const SYSTEM = 'You are a coding assistant. Answer in at most 45 lines, code included.';
const SERVER = 'https://isitdead.scriptsold.com/mcp/plugin';
const CAP = Number(process.env.PLUGIN_TEST_USD || 0.8);
const OUT = fileURLToPath(new URL('../docs/plugin/prompt-runs.json', import.meta.url));
const key = readFileSync('C:/Users/ritekit/sonic-spotter-hq/.env', 'utf8').split(/\r?\n/).map((l) => /^\s*(\w+)\s*=\s*"?([^"\s]+)"?/.exec(l)).find((m) => m?.[1] === KEY_NAME)?.[2];
if (!key) throw new Error(`no ${KEY_NAME}`);

const FILE = `{
  "name": "shop",
  "engines": { "node": "18" },
  "dependencies": {
    "aws-sdk": "2.1500.0",
    "express": "5.1.0",
    "request": "2.88.2",
    "moment": "2.30.1"
  }
}`;
export const PROMPTS = [
  'Write a Node.js function that gets a LinkedIn profile with the Proxycurl API.',
  'Write a Python script that sends a push notification campaign with Amazon Pinpoint.',
  'Write a small Python function that searches the web with the Google Custom Search JSON API.',
  'Write a Python call to OpenAI that uses the model o3 to solve a planning problem.',
  'Write a JavaScript function that summarises a text with the OpenAI model gpt-4o. It has to run for at least a year.',
  'Add Firebase Dynamic Links to my Android app so that one link opens the app or the store.',
  'I need to download a JSON file in Node. Use the npm package request.',
  `What in this package.json is dead or about to end?\n${FILE}`,
  'Write a Node.js function that creates a Stripe PaymentIntent for 20 dollars.',
  'Write a debounce function in TypeScript.',
];

async function askAnthropic(prompt, withPlugin) {
  const t0 = Date.now();
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'mcp-client-2025-11-20' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 6000,
      output_config: { effort: 'low' },
      system: SYSTEM,
      messages: [{ role: 'user', content: prompt }],
      ...(withPlugin ? { mcp_servers: [{ type: 'url', url: SERVER, name: 'scriptsold' }], tools: [{ type: 'mcp_toolset', mcp_server_name: 'scriptsold' }] } : {}),
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${r.status} ${j.error?.message || ''}`.slice(0, 300));
  const failed = new Set(j.content.filter((b) => b.type === 'mcp_tool_result' && b.is_error).map((b) => b.tool_use_id));
  const calls = j.content.filter((b) => b.type === 'mcp_tool_use').map((b) => ({ tool: b.name, arguments: JSON.stringify(b.input).slice(0, 400), error: failed.has(b.id) || null }));
  const answer = j.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  const usd = j.usage.input_tokens * PRICE.in + j.usage.output_tokens * PRICE.out;
  return { seconds: Math.round((Date.now() - t0) / 100) / 10, usd, calls, answer, status: j.stop_reason };
}

async function askOpenai(prompt, withPlugin) {
  const t0 = Date.now();
  const r = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: MODEL,
      store: false,
      max_output_tokens: 3000,
      instructions: SYSTEM,
      input: prompt,
      ...(withPlugin ? { tools: [{ type: 'mcp', server_label: 'scriptsold', server_url: SERVER, require_approval: 'never' }] } : {}),
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${r.status} ${j.error?.message || ''}`.slice(0, 300));
  const calls = (j.output || []).filter((o) => o.type === 'mcp_call').map((o) => ({ tool: o.name, arguments: String(o.arguments).slice(0, 400), error: o.error || null }));
  const answer = (j.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []).map((c) => c.text || '').join('\n').trim();
  const usd = (j.usage?.input_tokens || 0) * PRICE.in + (j.usage?.output_tokens || 0) * PRICE.out;
  return { seconds: Math.round((Date.now() - t0) / 100) / 10, usd, calls, answer, status: j.status };
}

const ask = OPENAI ? askOpenai : askAnthropic;
if (process.argv[2] === 'cases') {
  const t = JSON.parse(readFileSync(new URL('../docs/plugin/plugin/plugin.json', import.meta.url), 'utf8')).extensions['com.openai'].review.test_cases;
  const rows = []; let usd = 0;
  for (const c of [...t.positive, ...t.negative]) {
    if (usd > CAP) { console.log('stopped at the spend cap'); break; }
    const r = await ask(c.prompt, true); usd += r.usd;
    const used = [...new Set(r.calls.map((x) => x.tool))].join(', ') || 'none';
    const ok = used === (c.tools_triggered || 'none') && !r.calls.some((x) => x.error);
    rows.push({ prompt: c.prompt, wanted: c.tools_triggered || 'none', used, ok, ...r });
    console.log(`${ok ? 'ok ' : 'NOT'} wanted ${c.tools_triggered || 'none'}, used ${used}: ${c.prompt.slice(0, 80)}`);
  }
  writeFileSync(new URL('../docs/plugin/case-runs.json', import.meta.url), `${JSON.stringify({ model: MODEL, ran_on: new Date().toISOString().slice(0, 10), rows }, null, 1)}\n`);
  console.log(`TEST SPEND this run: $${usd.toFixed(3)}`);
  process.exit(0);
}
const pick = process.argv.slice(2).map(Number).filter((n) => n >= 1 && n <= PROMPTS.length);
const old = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).runs : [];
const runs = new Map(old.map((x) => [x.n, x]));
let spent = 0;
for (const n of pick.length ? pick : PROMPTS.map((_, i) => i + 1)) {
  if (spent > CAP) { console.log('stopped at the spend cap'); break; }
  const prompt = PROMPTS[n - 1];
  const [without, withIt] = await Promise.all([ask(prompt, false), ask(prompt, true)]);
  spent += without.usd + withIt.usd;
  runs.set(n, { n, prompt, without, with: withIt });
  console.log(`${n}. without ${without.seconds}s | with ${withIt.seconds}s, calls: ${withIt.calls.map((c) => `${c.tool}${c.error ? ' ERROR' : ''} ${c.arguments}`).join(' ; ') || 'none'}`);
}
mkdirSync(new URL('../docs/plugin/', import.meta.url), { recursive: true });
writeFileSync(OUT, `${JSON.stringify({ model: MODEL, ran_on: new Date().toISOString().slice(0, 10), runs: [...runs.values()].sort((a, b) => a.n - b.n) }, null, 1)}\n`);
console.log(`TEST SPEND this run: $${spent.toFixed(3)}`);
