// Row 6011: isitdead.scriptsold.com, a free single-purpose site and MCP server: "is this API dead?".
// One box: type an API, host, SDK, package or model id and get one plain verdict:
//   DEAD (date, vendor notice) / RETIRING ON <date> / DEPRECATED / ALIVE AS FAR AS WE KNOW
// with what replaces it and a "Watch this" link to Sunset Watch. No sign-in, no key, nothing stored, nothing logged.
// Same data as scriptsold.com (the published registry.json with the API graveyard and the model retirements, and the
// replacement options): read through the same functions as the Scriptsold MCP server, never copied.
// The same input gives the same answer: the registry is fixed per deploy and package registries are read with a 24-hour cache.
import { data, findApis, apiCard, text, toolError, makeMcpServer } from './mcp.js';
import { lookupPackage } from './scan-check.js';
import { createLimiter } from '../lib/limits.js';
import { openaiChallenge, pluginMcp } from './plugin-mcp.js';   // row 6823
import { pluginPageHtml } from './plugin-page.js';

export const HOST = 'isitdead.scriptsold.com';
export const ISITDEAD_VERSION = '0.1.0';
const ORIGIN = `https://${HOST}`;
const MAX_QUERY = 300;
// The page and the JSON check: 120 checks an hour per network address; the MCP tools: 300 calls an hour.
export const checkLimiter = createLimiter({ max: 120, windowMs: 3600 * 1000 });
export const isitdeadMcpLimiter = createLimiter({ max: 300, windowMs: 3600 * 1000 });

const norm = (s) => String(s || '').trim().toLowerCase();
const todayOf = (ctx) => new Date(ctx.now()).toISOString().slice(0, 10);

/** Every exact name an entry answers to: id, name, name without the vendor word, model ids, aliases, hosts, packages. */
function exactNames(api) {
  const names = [api.id, api.name, String(api.name || '').replace(/^\S+\s+/, ''), ...(api.aliases || []), ...(api.hosts || []), ...Object.values(api.packages || {}).flat()];
  if (api.retirement) names.push(...(api.retirement.ids || []));
  return new Set(names.map(norm).filter(Boolean));
}

/** The entries a query names, best first: exact names win; otherwise the Scriptsold detector and partial matches. */
export function matchEntries(query, reg) {
  const q = norm(query);
  if (!q) return [];
  const exact = reg.apis.filter((a) => exactNames(a).has(q));
  if (exact.length) return exact;
  return findApis(query, reg).map((r) => r.api);
}

/** Parses "npm:x", "pypi:x", "npm install x", "pip install x" or a bare package-like word. Null when it does not look like one. */
export function packageQuery(query) {
  const s = String(query || '').trim();
  let m = /^(?:npm[: ]\s*(?:i|install)?\s*|npm install\s+)(@?[a-z0-9][\w.\-/]*)$/i.exec(s);
  if (m) return { eco: 'npm', name: m[1].toLowerCase() };
  m = /^(?:pypi:|pip3? install\s+)([A-Za-z0-9][\w.\-]*)$/i.exec(s);
  if (m) return { eco: 'pypi', name: m[1].toLowerCase() };
  if (/^@?[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)?$/i.test(s) && !/\.(com|io|org|net|dev|ai|co)$/i.test(s) && s.length <= 100) return { eco: 'npm', name: s.toLowerCase(), guessed: true };
  return null;
}

function verdictOf(api, today) {
  if (api.status === 'scheduled') return api.date && api.date <= today ? 'DEAD' : 'RETIRING';
  if (api.status === 'deprecated') return 'DEPRECATED';
  return 'DEAD';   // ended, moved
}

function headlineOf(v, api) {
  if (v === 'RETIRING') return `RETIRING ON ${api.date}`;
  if (v === 'DEAD') return api.status === 'moved' ? `DEAD: moved${api.date ? ` on ${api.date}` : ''}` : `DEAD${api.date ? ` since ${api.date}` : ''}`;
  return v;
}

/** What replaces a listed entry: model ids for a model retirement, else the published replacement options (successor first). */
function replacementsOf(api, options) {
  if (api.retirement) {
    const ids = api.retirement.replacement || [];
    if (ids.length) return ids.map((id) => ({ name: id, kind: 'model', url: api.source?.url || null }));
    return api.retirement.replacementText ? [{ name: api.retirement.replacementText, kind: 'note', url: api.source?.url || null }] : [];
  }
  const opts = (options.apis?.[api.id] || []).map((o) => ({ name: o.name, kind: o.kind, url: o.url || null, effort: o.effort || null, covers: o.covers || '' }));
  if (opts.length) return opts.slice(0, 4);
  return api.successor ? [{ name: typeof api.successor === 'string' ? api.successor : api.successor.name, kind: 'successor', url: api.successor.url || null }] : [];
}

function entryAnswer(api, options, today, also) {
  const v = verdictOf(api, today);
  const card = apiCard(api);
  return {
    verdict: v,
    headline: headlineOf(v, api),
    name: api.name,
    id: api.id,
    date: api.date || null,
    summary: api.summary || '',
    source: api.source?.url || null,
    source_read_on: api.source?.read_on || null,
    replacements: replacementsOf(api, options),
    watch: v === 'DEAD' ? null : `https://watch.scriptsold.com/#watch=${encodeURIComponent(api.id)}`,
    page: api.retirement && v === 'RETIRING' ? `https://watch.scriptsold.com/calendar/${api.id}/` : card.page,
    also_matched: also,
  };
}

/** The one-box answer. Deterministic for a given input and deploy. */
export async function check(ctx, rawQuery) {
  const query = String(rawQuery || '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
  if (!query) return { ok: false, error: 'Type an API, host, SDK, package or model id.' };
  const { watchReg, options } = await data(ctx);
  const today = todayOf(ctx);
  const found = matchEntries(query, watchReg);
  if (found.length) {
    const rank = { RETIRING: 0, DEPRECATED: 1, DEAD: 2 };
    const sorted = [...found].sort((a, b) => (rank[verdictOf(a, today)] - rank[verdictOf(b, today)]) || String(a.date || '').localeCompare(String(b.date || '')) || a.id.localeCompare(b.id));
    const best = found.length === 1 ? found[0] : sorted[0];
    const also = sorted.filter((a) => a !== best).slice(0, 8).map((a) => ({ id: a.id, name: a.name, verdict: verdictOf(a, today), date: a.date || null }));
    return { ok: true, query, checked_on: today, listed: true, ...entryAnswer(best, options, today, also) };
  }
  const pkg = packageQuery(query);
  if (pkg) {
    const r = await lookupPackage(ctx, { eco: pkg.eco, name: pkg.name, version: '', exact: false });
    if (!r.error && r.deprecated) {
      return { ok: true, query, checked_on: today, listed: false, verdict: 'DEPRECATED', headline: 'DEPRECATED', name: `${pkg.name} (${pkg.eco === 'npm' ? 'npm' : 'PyPI'} package)`, id: null, date: null,
        summary: r.deprecated.message, source: r.deprecated.source || r.url, replacements: r.deprecated.replacement ? [{ name: r.deprecated.replacement, kind: 'maintainer', url: r.url }] : [],
        watch: null, page: r.url, also_matched: [], note: 'The maintainer marked this package deprecated on its registry. Their message above may name what to use instead.' };
    }
    if (!r.error) {
      return alive(query, today, watchReg, `${pkg.name} is on ${pkg.eco === 'npm' ? 'npm' : 'PyPI'} (latest ${r.latest}) and its maintainer has not marked it deprecated.${pkg.guessed ? ' Read as an npm package name; type pypi:<name> for a Python package.' : ''}`, r.url);
    }
  }
  return alive(query, today, watchReg, null, null);
}

function alive(query, today, reg, extra, source) {
  return { ok: true, query, checked_on: today, listed: false, verdict: 'ALIVE', headline: 'ALIVE AS FAR AS WE KNOW', name: query, id: null, date: null,
    summary: `Not on our list of ${reg.apis.length} shut-down, retiring, moved and deprecated APIs, SDKs and AI models.${extra ? ` ${extra}` : ''} That is not proof it works: check the vendor's status page and changelog.`,
    source, replacements: [], watch: null, page: null, also_matched: [] };
}

/** Upcoming retirements (status scheduled, date from today), soonest first. */
export async function upcoming(ctx, { days = 90, vendor = '' } = {}) {
  const { watchReg } = await data(ctx);
  const today = todayOf(ctx);
  const until = new Date(Date.parse(today) + Math.max(1, Math.min(730, Number(days) || 90)) * 86400000).toISOString().slice(0, 10);
  const v = norm(vendor);
  return watchReg.apis
    .filter((a) => a.status === 'scheduled' && a.date && a.date >= today && a.date <= until)
    .filter((a) => !v || norm(a.name).includes(v) || norm(a.retirement?.vendorName).includes(v) || norm(a.retirement?.vendor) === v)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((a) => ({ id: a.id, name: a.name, date: a.date, kind: a.retirement ? 'model' : 'api', replacement: replacementsOf(a, {}).map((r) => r.name).join(', ') || null, source: a.source?.url || null, watch: `https://watch.scriptsold.com/#watch=${encodeURIComponent(a.id)}` }));
}

// ── MCP tools ─────────────────────────────────────────────────────────────────────────────────────────────────────
const TOOLS = [
  {
    name: 'is_api_dead',
    title: 'Is this API dead?',
    description: 'One plain verdict for a third-party API, endpoint host, SDK, package or AI model id: DEAD (with the date and the vendor\'s own notice), RETIRING ON a date, DEPRECATED, or ALIVE AS FAR AS WE KNOW. Includes what replaces it and a link to get an email before the date. Not being on the list is not proof an API works.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'An API name, host (api.example.com), URL, SDK or package name (npm:x, pypi:x) or model id (gpt-4o)', maxLength: MAX_QUERY } }, required: ['query'] },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'list_upcoming_retirements',
    title: 'Upcoming API and model retirements',
    description: 'APIs and AI models whose vendors announced an end date in the next N days (default 90, at most 730), soonest first, each with its replacement and the vendor notice. Optional vendor filter (for example openai, anthropic, google).',
    inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 730 }, vendor: { type: 'string', maxLength: 60 } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'suggest_replacement',
    title: 'What replaces it?',
    description: 'For a dead, retiring or deprecated API, SDK or model: the replacements on record (the vendor\'s successor, other vendors, open-source options or the new model id), with the effort to switch where known. Send the same text you would send to is_api_dead.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: MAX_QUERY } }, required: ['query'] },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

const HANDLERS = {
  async is_api_dead(ctx, args) {
    const r = await check(ctx, args.query);
    return r.ok ? text(r) : toolError(r.error);
  },
  async list_upcoming_retirements(ctx, args) {
    const items = await upcoming(ctx, { days: args.days, vendor: args.vendor });
    return text({ count: items.length, items: items.slice(0, 100), ...(items.length > 100 ? { note: 'First 100 shown; narrow with days or vendor.' } : {}), calendar: 'https://watch.scriptsold.com/calendar/' });
  },
  async suggest_replacement(ctx, args) {
    const r = await check(ctx, args.query);
    if (!r.ok) return toolError(r.error);
    if (r.verdict === 'ALIVE') return text({ query: r.query, verdict: r.verdict, replacements: [], message: 'Not on the list as dead, retiring or deprecated, so there is no replacement on record.' });
    return text({ query: r.query, verdict: r.verdict, headline: r.headline, name: r.name, replacements: r.replacements, source: r.source, more: r.id ? `https://scriptsold.com/mcp (get_replacement with "${r.id}" gives the fields each option covers and misses)` : null });
  },
};

const isitdeadMcp = makeMcpServer({
  tools: TOOLS,
  handlers: HANDLERS,
  limiter: isitdeadMcpLimiter,
  docs: ORIGIN,
  serverInfo: { name: 'isitdead', title: 'Is it dead? (Scriptsold)', version: ISITDEAD_VERSION },
  instructions: 'Ask whether an API, SDK, package or AI model has been shut down or is retiring (is_api_dead), list what retires soon (list_upcoming_retirements), and get what replaces it (suggest_replacement). Free, no key. To scan a whole repository, use https://scriptsold.com/scan/ or the Scriptsold MCP at https://scriptsold.com/mcp .',
});

// ── the page ──────────────────────────────────────────────────────────────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : null);
const link = (u, label) => (safeUrl(u) ? `<a href="${esc(u)}" rel="noopener">${esc(label)}</a>` : esc(label));
const EXAMPLES = ['proxycurl', 'gpt-4o', 'Clearbit Logo API', 'request', 'api.twitter.com'];
const COLORS = { DEAD: '#9b1c1c', RETIRING: '#92400e', DEPRECATED: '#6b4f00', ALIVE: '#14532d' };

function resultHtml(r) {
  if (!r) return '';
  if (!r.ok) return `<p class="err">${esc(r.error)}</p>`;
  const reps = r.replacements.length ? `<h3>What replaces it</h3><ul>${r.replacements.map((x) => `<li>${link(x.url, x.name)}${x.effort ? ` <span class="muted">(${esc(String(x.effort).replace(/_/g, ' '))})</span>` : ''}</li>`).join('')}</ul>` : '';
  const also = r.also_matched.length ? `<details><summary>Also matched (${r.also_matched.length})</summary><ul>${r.also_matched.map((a) => `<li><a href="/?q=${encodeURIComponent(a.id)}">${esc(a.name)}</a>: ${esc(a.verdict)}${a.date ? ` ${esc(a.date)}` : ''}</li>`).join('')}</ul></details>` : '';
  return `<section class="result" aria-live="polite">
<p class="verdict" style="color:${COLORS[r.verdict]}">${esc(r.headline)}</p>
<p class="name">${esc(r.name)}</p>
<p>${esc(r.summary)}</p>
${r.source ? `<p>Source: ${link(r.source, new URL(r.source).hostname)}${r.source_read_on ? ` <span class="muted">(read ${esc(r.source_read_on)})</span>` : ''}</p>` : ''}
${reps}
${r.watch ? `<p><a class="btn" href="${esc(r.watch)}">Watch this: email me before it changes</a></p>` : ''}
${r.page ? `<p>${link(r.page, 'Full details')}</p>` : ''}
${also}
<p class="muted">Checked ${esc(r.checked_on)}. Same question, same answer.</p>
</section>`;
}

function pageHtml(q, r) {
  const title = r && r.ok ? `${r.headline}: ${r.name} | Is it dead?` : 'Is this API dead? Free check for APIs, SDKs, packages and AI models';
  const desc = 'Type an API, host, SDK, package or AI model id. Get one answer: dead (with the date and the vendor notice), retiring on a date, deprecated, or alive as far as we know. Free, no sign-in, also as an MCP server.';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${ORIGIN}/">
${q ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:title" content="Is this API dead?"><meta property="og:description" content="${esc(desc)}">
<style>
body{font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:720px;margin:0 auto;padding:32px 20px;color:#1f2328;background:#fff}
h1{font-size:2rem;margin:0 0 4px}h3{margin:18px 0 6px;font-size:1rem}.sub{color:#57606a;margin:0 0 20px}
form{display:flex;gap:8px}input{flex:1;font:inherit;padding:10px 12px;border:1px solid #8c959f;border-radius:8px}
button,.btn{font:inherit;padding:10px 16px;border-radius:8px;border:0;background:#1f2328;color:#fff;cursor:pointer;text-decoration:none;display:inline-block}
.ex{margin:10px 0 0;color:#57606a;font-size:.92rem}.ex a{margin-right:10px}
.result{margin:28px 0;padding:20px;border:1px solid #d0d7de;border-radius:12px}.verdict{font-size:1.6rem;font-weight:700;margin:0}
.name{font-weight:600;margin:4px 0 10px}.muted{color:#57606a;font-size:.9rem}.err{color:#9b1c1c}
footer{margin-top:40px;border-top:1px solid #d0d7de;padding-top:16px;color:#57606a;font-size:.92rem}code{background:#f6f8fa;padding:1px 5px;border-radius:4px}
a{color:#0969da}
</style></head><body>
<h1>Is this API dead?</h1>
<p class="sub">Type an API, host, SDK, package or AI model id. One answer: dead, retiring on a date, deprecated, or alive as far as we know.</p>
<form method="get" action="/" role="search"><label for="q" class="muted" style="position:absolute;left:-9999px">API, host, SDK, package or model id</label>
<input id="q" name="q" value="${esc(q)}" placeholder="proxycurl, gpt-4o, api.twitter.com, npm:request" maxlength="${MAX_QUERY}" autofocus>
<button type="submit">Check</button></form>
<p class="ex">Try: ${EXAMPLES.map((e) => `<a href="/?q=${encodeURIComponent(e)}">${esc(e)}</a>`).join('')}</p>
${resultHtml(r)}
<footer>
<p><strong>For coding agents:</strong> this is also an MCP server, free and without a key: <code>${ORIGIN}/mcp</code> (tools <code>is_api_dead</code>, <code>list_upcoming_retirements</code>, <code>suggest_replacement</code>). JSON: <code>${ORIGIN}/api/check?q=proxycurl</code>.</p>
<p>In ChatGPT, Codex or another assistant: <a href="/plugin">what the Scriptsold plugin checks</a> before code is written, and what a watched project adds.</p>
<p>Whole codebase? <a href="https://scriptsold.com/scan/">Scan your repository on Scriptsold</a>: every dead or retiring API call, end-of-life runtime and deprecated package, with file and line.</p>
<p>Answers come from the Scriptsold list of shut-down, retiring, moved and deprecated APIs and AI models, each with the vendor's own notice, and from the npm and PyPI registries for packages. Not on the list is not proof an API works. Nothing you type is stored. <a href="https://watch.scriptsold.com/privacy">Privacy</a> · <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans" aria-label="Terms: the terms for using Scriptsold and its paid plans">Terms</a>.</p>
</footer></body></html>`;
}

const SEC_HEADERS = {
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
};

const ROBOTS = `User-agent: *\nAllow: /$\nAllow: /plugin$\nAllow: /llms.txt\nDisallow: /\n`;
const LLMS = `# Is it dead? (isitdead.scriptsold.com)\n\n> One verdict for an API, SDK, package or AI model: DEAD (date and vendor notice), RETIRING ON <date>, DEPRECATED, or ALIVE AS FAR AS WE KNOW, with what replaces it. Free, no key. Run by Scriptsold.\n\n- Page: ${ORIGIN}/?q=<query>\n- JSON: ${ORIGIN}/api/check?q=<query>\n- MCP (Streamable HTTP, no key): ${ORIGIN}/mcp , tools is_api_dead, list_upcoming_retirements, suggest_replacement\n- For ChatGPT, Codex and other assistants (up to 20 names or one file per call): ${ORIGIN}/mcp/plugin , tools check_before_use, check_file, ending_soon. What it checks: ${ORIGIN}/plugin\n- Whole repository scan: https://scriptsold.com/scan/\n`;

/** Everything on isitdead.scriptsold.com. */
export async function isItDead(ctx, request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (path === '/mcp' || path === '/mcp/') return isitdeadMcp(ctx, request);
  if (path === '/mcp/plugin') return pluginMcp(ctx, request);   // row 6823: ChatGPT and Codex
  if (path === '/.well-known/openai-apps-challenge') return openaiChallenge(ctx);
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD', 'cache-control': 'no-store' } });
  if (path === '/robots.txt') return new Response(ROBOTS, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
  if (path === '/llms.txt') return new Response(LLMS, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
  if (path === '/plugin') return new Response(request.method === 'HEAD' ? null : pluginPageHtml(), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', ...SEC_HEADERS } });
  const q = (url.searchParams.get('q') || '').slice(0, MAX_QUERY);
  if (path === '/api/check') {
    if (!q.trim()) return Response.json({ ok: false, error: 'Add ?q= with an API, host, SDK, package or model id.' }, { status: 400, headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
    if (!checkLimiter.hit(ip, ctx.now())) return Response.json({ ok: false, error: 'Too many checks from this network. Try again in an hour.' }, { status: 429, headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
    return Response.json(await check(ctx, q), { headers: { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' } });
  }
  if (path !== '/' && path !== '/index.html') return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  let r = null;
  if (q.trim()) r = checkLimiter.hit(ip, ctx.now()) ? await check(ctx, q) : { ok: false, error: 'Too many checks from this network. Try again in an hour.' };
  return new Response(request.method === 'HEAD' ? null : pageHtml(q, r), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': q ? 'public, max-age=3600' : 'public, max-age=300', ...SEC_HEADERS } });
}
