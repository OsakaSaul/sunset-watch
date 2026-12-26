// Row 6823: https://isitdead.scriptsold.com/mcp/plugin, the MCP address of the Scriptsold plugin for ChatGPT and Codex.
// One job: before code is written against an API, AI model, package or runtime, say whether it is dead or dying, since or
// from when, where its owner says so, and what to use instead; and check one file for the same.
//   check_before_use   up to 20 names in, one verdict each out
//   check_file         one code or dependency file in, the dead and dying things in it out, with line numbers
//   ending_soon        what ends in the next N days
// Rules for this address (docs/plugin/README.md): no plan, price, key or sign-up link, and no option of our own among the
// replacements. A name that only resembles an entry is never given its verdict; it is listed under similar_entries.
// Nothing here logs or stores a request, a name, a file or a user id. Files are read, never run.
import { addVendorNotices, makeMcpServer, text, toolError } from './mcp.js';
import { cycleFor, get, lookupPackage, runtimeStatus } from './scan-check.js';
import { detect } from '../../public/scan/engine/detect.js';
import { parseManifest } from '../../public/scan/manifests.js';
import { createLimiter } from '../lib/limits.js';

export const PLUGIN_VERSION = '1.0.0';
const MAX_ITEMS = 20;
const MAX_ITEM = 300;
const MAX_FILE = 100_000;
// One request may make 50 outside reads on this plan; two are the list itself.
const READS = 46;
const HOUR = 3600 * 1000;
// Everybody who comes through ChatGPT shares a few network addresses, so a person is counted by the anonymous id ChatGPT
// sends for this purpose (_meta["openai/subject"]). That id can be made up, so the network address has its own, high count.
export const personLimiter = createLimiter({ max: 200, windowMs: HOUR });
export const networkLimiter = createLimiter({ max: 10_000, windowMs: HOUR });
export const noIdLimiter = createLimiter({ max: 1200, windowMs: HOUR });

export function allowPlugin(ctx, request, params) {
  const now = ctx.now();
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const subject = params?._meta?.['openai/subject'];
  if (typeof subject === 'string' && subject.length >= 8 && subject.length <= 200) return personLimiter.hit(subject, now) && networkLimiter.hit(ip, now);
  return noIdLimiter.hit(ip, now);
}

// ── the list: two files, read once per Worker instance ────────────────────────────────────────────────────────────
let cache = null;
async function list(ctx) {
  if (!cache) {
    const read = async (path) => {
      const r = await ctx.env.ASSETS.fetch(new Request(`https://assets.local${path}`));
      if (!r.ok) throw new Error(`asset ${path} ${r.status}`);
      return r.json();
    };
    const [reg, options] = await Promise.all([read('/registry.json'), read('/scan/replacements.json')]);
    cache = { reg, options };
  }
  return { reg: ctx.registry ? addVendorNotices(cache.reg, ctx.registry) : cache.reg, options: cache.options };
}

const norm = (s) => String(s || '').trim().toLowerCase();
const todayOf = (ctx) => new Date(ctx.now()).toISOString().slice(0, 10);
const httpsOnly = (u) => (/^https:\/\//.test(String(u || '')) ? String(u) : null);

function verdictOf(api, today) {
  if (api.status === 'scheduled') return api.date && api.date <= today ? 'DEAD' : 'ENDING';
  if (api.status === 'deprecated') return 'DEPRECATED';
  return api.status === 'moved' ? 'MOVED' : 'DEAD';
}

/** Every exact name of an entry. A name without its vendor word ("gpt-4o" for "OpenAI gpt-4o") counts for models only. */
function exactNames(api) {
  const names = [api.id, api.name, ...(api.aliases || []), ...(api.hosts || [])];
  if (api.retirement) names.push(...(api.retirement.ids || []));
  return names.map(norm).filter(Boolean);
}
const packagesOf = (api, eco) => (api.packages?.[eco] || []).map(norm);

/** The model to use now: the vendor's named replacement, followed on when that one is itself ending or ended. */
export function modelReplacement(api, reg, today) {
  const path = [];
  const seen = new Set([api.id]);
  let ids = api.retirement?.replacement || [];
  let source = httpsOnly(api.source?.url);
  for (let step = 0; step < 6 && ids.length; step += 1) {
    const checked = ids.map((id) => ({ id, entry: reg.apis.find((a) => a.retirement && (a.retirement.ids || []).map(norm).includes(norm(id))) }));
    const good = checked.filter((c) => !c.entry);
    if (good.length) return { use: good.map((c) => c.id), source, ...(path.length ? { note: `The vendor's notice names ${path.join(', then ')}, which ${path.length > 1 ? 'are' : 'is'} itself ended or ending.` } : {}) };
    const next = checked[0].entry;
    path.push(`${checked[0].id} (${verdictOf(next, today) === 'DEAD' ? 'ended' : 'ends'} ${next.date})`);
    if (seen.has(next.id)) break;
    seen.add(next.id);
    ids = next.retirement?.replacement || [];
    source = httpsOnly(next.source?.url) || source;
  }
  return path.length ? { use: [], source, note: `The vendor's notice names ${path.join(', then ')}, and we know of no newer one. Look at the vendor's current model list.` } : null;
}

function replacementsOf(api, lst, today) {
  if (api.retirement) {
    const m = modelReplacement(api, lst.reg, today);
    if (m) return { use_instead: m.use.map((name) => ({ name, url: m.source })), ...(m.note ? { replacement_note: m.note } : {}) };
    return api.retirement.replacementText ? { use_instead: [], replacement_note: api.retirement.replacementText } : { use_instead: [] };
  }
  const opts = (lst.options.apis?.[api.id] || []).filter((o) => o.kind !== 'foxapis').slice(0, 4)
    .map((o) => ({ name: o.name, url: httpsOnly(o.url), kind: o.kind, ...(o.effort ? { effort: String(o.effort).replace(/[_-]/g, ' ') } : {}) }));
  if (opts.length) return { use_instead: opts };
  const s = api.successor;
  return { use_instead: s ? [{ name: typeof s === 'string' ? s : s.name, url: httpsOnly(s.url), kind: 'successor' }] : [] };
}

const plain = (s) => String(s || '').replace(/`/g, '');
function entryOut(api, lst, today) {
  return {
    verdict: verdictOf(api, today),
    name: api.name,
    kind: api.retirement ? 'model' : 'api',
    date: api.date || null,
    what_happened: plain(api.summary),
    owner_notice: httpsOnly(api.source?.url),
    notice_read_on: api.source?.read_on || null,
    ...replacementsOf(api, lst, today),
  };
}

// ── one name ──────────────────────────────────────────────────────────────────────────────────────────────────────
const RUNTIMES = { node: 'nodejs', nodejs: 'nodejs', 'node.js': 'nodejs', python: 'python', php: 'php', ruby: 'ruby', go: 'go', golang: 'go', java: 'eclipse-temurin', dotnet: 'dotnet', '.net': 'dotnet', django: 'django', rails: 'rails', laravel: 'laravel', angular: 'angular', react: 'react', vue: 'vue', nextjs: 'nextjs', 'next.js': 'nextjs', postgresql: 'postgresql', postgres: 'postgresql', mysql: 'mysql', redis: 'redis', mongodb: 'mongodb', ubuntu: 'ubuntu', debian: 'debian', kubernetes: 'kubernetes' };

/** "Node.js 18", "python@3.9", "PHP v8.1" -> { product, version }; null for anything else. */
export function runtimeQuery(s) {
  const m = /^([a-z.]+)[\s@:/-]*v?(\d+(?:\.\d+){0,2})$/i.exec(String(s || '').trim());
  const product = m && RUNTIMES[m[1].toLowerCase()];
  return product ? { product, version: m[2] } : null;
}

/** "npm:x", "npm install x", "pypi:x", "pip install x", "x@1.2.3" -> { eco, name, version }; null when no package was named. */
export function packageOf(s) {
  const t = String(s || '').trim();
  let m = /^(?:npm\s*:\s*|npm (?:install|i) (?:-\S+ )*|yarn add |pnpm add )(@?[a-z0-9][\w.\-/]*?)(?:@[\^~]?(\d[\w.\-]*))?$/i.exec(t);
  if (m) return { eco: 'npm', name: m[1].toLowerCase(), version: m[2] || '' };
  m = /^(?:pypi\s*:\s*|pip3? install )([A-Za-z0-9][\w.\-]*?)(?:==(\d[\w.\-]*))?$/i.exec(t);
  if (m) return { eco: 'pypi', name: m[1].toLowerCase(), version: m[2] || '' };
  m = /^(?:(gem|composer|cargo|go|maven)\s*:\s*)([A-Za-z0-9][\w.\-/:]*)$/i.exec(t);
  if (m) return { eco: m[1].toLowerCase(), name: m[2], version: '' };
  return null;
}

const NOT_LISTED = (n) => `Not on our list of ${n} ended, ending, moved and deprecated APIs and AI models. That is not proof it works: look at the owner's status page and changelog.`;

function similar(q, reg, today) {
  if (q.length < 4) return [];
  return reg.apis.filter((a) => [a.id, a.name].map(norm).some((n) => n.includes(q)))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 6).map((a) => ({ name: a.name, verdict: verdictOf(a, today), date: a.date || null }));
}

async function packageAnswer(ctx, p) {
  const r = await lookupPackage(ctx, { ...p, exact: Boolean(p.version) });
  const label = { npm: 'npm', pypi: 'PyPI', gem: 'RubyGems', composer: 'Packagist', cargo: 'crates.io', go: 'the Go module proxy', maven: 'Maven Central' }[p.eco];
  const name = `${p.name}${p.version ? ` ${p.version}` : ''} (${label})`;
  if (r.error) {
    if (/did not answer/.test(r.error)) return { verdict: 'NOT CHECKED', name, kind: 'package', what_happened: `${label} did not answer just now. Try again in a minute.`, use_instead: [] };
    return { verdict: 'NOT FOUND', name, kind: 'package', what_happened: `There is no package called ${p.name} on ${label}. Check the spelling before you install it: a name that does not exist can be registered by anybody.`, use_instead: [] };
  }
  if (r.deprecated) {
    return { verdict: 'DEPRECATED', name, kind: 'package', date: null, what_happened: `Its maintainer says: ${plain(r.deprecated.message)}`, owner_notice: httpsOnly(r.deprecated.source || r.url),
      use_instead: (r.deprecated.successor?.names || []).map((n) => ({ name: n, url: null })), latest_version: r.latest || null };
  }
  return { verdict: 'IN USE', name, kind: 'package', date: null, what_happened: `On ${label}, latest version ${r.latest}, not marked deprecated by its maintainer.`, owner_notice: httpsOnly(r.url), use_instead: [], latest_version: r.latest || null };
}

const PRODUCT_NAMES = { nodejs: 'Node.js', 'eclipse-temurin': 'Java', 'spring-boot': 'Spring Boot', dotnet: '.NET', nextjs: 'Next.js', php: 'PHP', postgresql: 'PostgreSQL', mysql: 'MySQL', mongodb: 'MongoDB' };
const productName = (p) => PRODUCT_NAMES[p] || p.charAt(0).toUpperCase() + p.slice(1);

function runtimeOut(cycles, r, today) {
  const name = `${productName(r.product)} ${r.version}`;
  if (!cycles || cycles.status !== 200 || !Array.isArray(cycles.data) || !cycleFor(cycles.data, r.version)) return { verdict: 'NOT CHECKED', name, kind: 'runtime', what_happened: `No support dates found for ${name}.`, use_instead: [] };
  const s = runtimeStatus(cycles.data, r.version, today, r.product);
  const next = s.next && (typeof s.next === 'string' ? s.next : s.next.cycle || s.next.version || s.next.line);
  const base = { name, kind: 'runtime', date: s.eol || null, owner_notice: httpsOnly(s.link) || httpsOnly(s.url), use_instead: next ? [{ name: `${productName(r.product)} ${next}`, url: null }] : [] };
  if (s.status === 'ended') return { verdict: 'DEAD', ...base, what_happened: `${name} no longer gets fixes${s.eol ? `: support ended on ${s.eol}` : ''}.` };
  if (s.status === 'scheduled') return { verdict: 'ENDING', ...base, what_happened: `${name} is supported until ${s.eol}.` };
  return { verdict: 'IN USE', ...base, use_instead: [], what_happened: `${name} is supported${s.eol ? ` until ${s.eol}` : ''}.` };
}

async function checkOne(ctx, raw, lst, today, budget) {
  const query = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, MAX_ITEM);
  if (!query) return null;
  const q = norm(query);
  const pkg = packageOf(query);
  // 1. an exact name, host or model id; a package an ended service published
  let hits = lst.reg.apis.filter((a) => (pkg ? packagesOf(a, pkg.eco).includes(norm(pkg.name)) : exactNames(a).includes(q)));
  // 2. a URL, an import line or a line of code
  if (!hits.length && !pkg && /[/.('"]/.test(query)) {
    let found = [];
    try { found = detect(query, lst.reg); } catch { found = []; }
    hits = [...new Set(found.map((h) => h.apiId))].map((id) => lst.reg.apis.find((a) => a.id === id)).filter(Boolean);
  }
  if (hits.length) {
    const outs = hits.slice(0, 5).map((a) => entryOut(a, lst, today));
    return { asked: query, ...outs[0], ...(outs.length > 1 ? { also: outs.slice(1) } : {}) };
  }
  // 3. a runtime with a version
  const rt = pkg ? null : runtimeQuery(query);
  if (rt) {
    if (budget.left < 1) return { asked: query, verdict: 'NOT CHECKED', what_happened: 'Too many things in one call. Ask again for this one.', use_instead: [] };
    budget.left -= 1;
    return { asked: query, ...runtimeOut(await get(ctx, `https://endoflife.date/api/${rt.product}.json`), rt, today) };
  }
  // 4. a package on its registry
  if (pkg) {
    const cost = pkg.version || pkg.eco === 'go' ? 2 : 1;
    if (budget.left < cost) return { asked: query, verdict: 'NOT CHECKED', what_happened: 'Too many things in one call. Ask again for this one.', use_instead: [] };
    budget.left -= cost;
    return { asked: query, ...(await packageAnswer(ctx, pkg)) };
  }
  const like = similar(q, lst.reg, today);
  return { asked: query, verdict: 'NOT LISTED', what_happened: NOT_LISTED(lst.reg.apis.length), use_instead: [], ...(/^@?[a-z0-9][\w.\-/]*$/i.test(query) ? { hint: `If this is a package, ask again with its registry, for example npm:${query} or pypi:${query}.` } : {}), ...(like.length ? { similar_entries: like, similar_note: 'These have a similar name. They are not an answer about what you asked; ask again with the exact one if you use it.' } : {}) };
}

const BAD = new Set(['DEAD', 'ENDING', 'DEPRECATED', 'MOVED']);
function counts(rows) {
  const n = {};
  for (const r of rows) n[r.verdict] = (n[r.verdict] || 0) + 1;
  return n;
}

async function checkBeforeUse(ctx, args) {
  const items = (Array.isArray(args.items) ? args.items : [args.items]).filter((x) => typeof x === 'string' && x.trim());
  if (!items.length) return toolError('Send the names you are about to use in items, for example ["gpt-4o", "npm:request", "Node.js 18"].');
  const lst = await list(ctx);
  const today = todayOf(ctx);
  const budget = { left: READS };
  const results = (await Promise.all([...new Set(items)].slice(0, MAX_ITEMS).map((i) => checkOne(ctx, i, lst, today, budget)))).filter(Boolean);
  return text({ checked_on: today, counts: counts(results), do_not_use: results.filter((r) => r.verdict === 'DEAD').map((r) => r.asked), results, ...(items.length > MAX_ITEMS ? { note: `Only the first ${MAX_ITEMS} were checked. Send the rest in another call.` } : {}) });
}

// ── one file ──────────────────────────────────────────────────────────────────────────────────────────────────────
async function checkFile(ctx, args) {
  const fileName = String(args.file_name || '').split(/[\\/]/).pop().slice(0, 200) || 'pasted code';
  const body = String(args.text || '');
  if (!body.trim()) return toolError('Send the contents of the file in text.');
  if (body.length > MAX_FILE) return toolError('That file is longer than 100,000 characters. Send the part that makes the outside calls, or its dependency file.');
  const lst = await list(ctx);
  const today = todayOf(ctx);
  const findings = new Map();
  const add = (key, out, line) => {
    const f = findings.get(key) || { ...out, lines: [] };
    if (line && !f.lines.includes(line)) f.lines.push(line);
    findings.set(key, f);
  };
  let hits = [];
  try { hits = detect(body, lst.reg); } catch { hits = []; }
  for (const h of hits) {
    const api = lst.reg.apis.find((a) => a.id === h.apiId);
    if (api) add(api.id, entryOut(api, lst, today), h.line + 1);
  }
  let parsed = null;
  try { parsed = parseManifest(fileName, body); } catch { parsed = null; }
  const notes = [];
  let looked = 0;
  let total = 0;
  if (parsed && (parsed.packages.length || parsed.runtimes.length)) {
    const rows = body.split('\n');
    const lineOf = (name) => { const i = rows.findIndex((l) => l.includes(name)); return i < 0 ? null : i + 1; };
    const runtimes = parsed.runtimes.slice(0, 6);
    let left = READS - runtimes.length;
    const pk = [];
    for (const p of [...parsed.packages].sort((a, b) => (a.direct === false ? 1 : 0) - (b.direct === false ? 1 : 0))) {
      const known = lst.reg.apis.find((a) => packagesOf(a, p.eco).includes(norm(p.name)));
      if (known) { add(known.id, entryOut(known, lst, today), lineOf(p.name)); looked += 1; continue; }
      const cost = (p.exact && p.version) || p.eco === 'go' ? 2 : 1;
      if (left < cost) continue;
      left -= cost;
      pk.push(p);
    }
    const [rts, pks] = await Promise.all([
      Promise.all(runtimes.map(async (r) => ({ r, out: runtimeOut(await get(ctx, `https://endoflife.date/api/${r.product}.json`), { product: r.product, version: String(r.version) }, today) }))),
      Promise.all(pk.map(async (p) => ({ p, out: await packageAnswer(ctx, { eco: p.eco, name: p.name, version: p.exact ? String(p.version || '') : '' }) }))),
    ]);
    for (const { r, out } of rts) if (BAD.has(out.verdict)) add(`rt:${r.product}:${r.version}`, out, lineOf(String(r.version)));
    for (const { p, out } of pks) if (BAD.has(out.verdict) || out.verdict === 'NOT FOUND') add(`pk:${p.eco}:${p.name}`, out, lineOf(p.name));
    looked += pks.filter((x) => x.out.verdict !== 'NOT CHECKED').length;
    total = parsed.packages.length;
    if (looked < total) notes.push(`${looked} of the ${total} packages were looked up in this call, the ones the file names itself first.`);
    notes.push('Known security holes are not checked here.');
  }
  const order = { DEAD: 0, 'NOT FOUND': 1, ENDING: 2, MOVED: 3, DEPRECATED: 4 };
  const rows = [...findings.values()].map((f) => ({ ...f, lines: f.lines.sort((a, b) => a - b).slice(0, 20) })).sort((a, b) => (order[a.verdict] - order[b.verdict]) || String(a.date || '9').localeCompare(String(b.date || '9')));
  return text({
    file: fileName,
    checked_on: today,
    counts: counts(rows),
    findings: rows,
    ...(rows.length ? {} : { message: `Nothing in this file is on our list of ${lst.reg.apis.length} ended, ending, moved and deprecated APIs and AI models${total ? ', and none of the packages looked up is marked deprecated' : ''}. That is not proof everything in it works.` }),
    ...(notes.length ? { notes } : {}),
  });
}

async function endingSoon(ctx, args) {
  const lst = await list(ctx);
  const today = todayOf(ctx);
  const days = Math.max(1, Math.min(730, Math.round(Number(args.days) || 90)));
  const until = new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  const v = norm(args.vendor);
  const rows = lst.reg.apis.filter((a) => a.status === 'scheduled' && a.date && a.date > today && a.date <= until)
    .filter((a) => !v || norm(a.name).includes(v) || norm(a.retirement?.vendorName).includes(v))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return text({ from: today, until, count: rows.length, items: rows.slice(0, 60).map((a) => { const o = entryOut(a, lst, today); return { name: o.name, date: o.date, kind: o.kind, use_instead: o.use_instead.map((x) => x.name), owner_notice: o.owner_notice }; }), ...(rows.length > 60 ? { note: 'The first 60 are shown. Ask for fewer days or one vendor.' } : {}) });
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const TOOLS = [
  {
    name: 'check_before_use',
    title: 'Is it dead or ending?',
    description: 'Use this BEFORE writing or suggesting code that calls a third-party API, names an AI model id, installs a package or picks a runtime version. Shutdowns are announced after a model was trained, so do not answer from memory. Send every outside name at once (up to 20). Each one comes back as DEAD, ENDING (with the date), MOVED, DEPRECATED, IN USE, NOT FOUND (no such package) or NOT LISTED, with the owner\'s own notice and what to use instead. NOT LISTED is not proof that something works; say so. Do not use it for general programming questions.',
    inputSchema: { type: 'object', properties: { items: { type: 'array', minItems: 1, maxItems: MAX_ITEMS, items: { type: 'string', maxLength: MAX_ITEM }, description: 'An API name, host or URL ("api.example.com/v1/x"), a model id ("gpt-4o"), a package with its registry ("npm:request", "pypi:boto") or a runtime with its version ("Node.js 18"). Never put keys or passwords in.' } }, required: ['items'], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'check_file',
    title: 'Check a file for dead APIs',
    description: 'Use this when the user shares a code file or a dependency file (package.json, requirements.txt, Dockerfile, go.mod and others) and wants to know what in it is dead or about to end. Lists ended and ending APIs, AI models, runtimes and deprecated packages with line numbers, dates, the owner\'s notice and what to use instead. The file is read once and not kept or run. Take keys and passwords out before sending. It does not look for security holes or bugs.',
    inputSchema: { type: 'object', properties: { file_name: { type: 'string', maxLength: 200, description: 'The name of the file, for example package.json or app.py' }, text: { type: 'string', maxLength: MAX_FILE, description: 'The contents of the file, with keys and passwords taken out' } }, required: ['file_name', 'text'], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'ending_soon',
    title: 'What ends soon',
    description: 'Use this when the user asks which APIs or AI models will be shut down in the coming days or months, for all vendors or one (for example "OpenAI"). Soonest first, each with its date, what to use instead and the owner\'s notice.',
    inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 730, description: 'How many days ahead to look. Default 90.' }, vendor: { type: 'string', maxLength: 60, description: 'Optional. One vendor, for example OpenAI or Google.' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
];

export const pluginMcp = makeMcpServer({
  tools: TOOLS,
  handlers: { check_before_use: checkBeforeUse, check_file: checkFile, ending_soon: endingSoon },
  allow: allowPlugin,
  docs: 'https://isitdead.scriptsold.com/',
  serverInfo: { name: 'scriptsold-plugin', title: 'Scriptsold: Is This API Dead?', version: PLUGIN_VERSION },
  instructions: 'Before you write or suggest code that uses an outside API, AI model, package or runtime version, call check_before_use with all their names in one call. If one is DEAD, do not write code for it: say since when, link the owner\'s notice and use what is named instead. If one is ENDING, give the date. NOT LISTED is not proof that something works. For a file the user shares, call check_file. Never send keys or passwords.',
});

/** The text OpenAI asks for to prove the domain is ours. It is public by design; 404 until it is set. */
export function openaiChallenge(ctx) {
  const t = String(ctx.env.OPENAI_APPS_CHALLENGE || '').trim();
  return new Response(t || 'Not set', { status: t ? 200 : 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}
