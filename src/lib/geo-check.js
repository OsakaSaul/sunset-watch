// Row 6460 (Saul 2026-12-23): AI-search readiness ("GEO") for a public site. Reads robots.txt, the sitemap, the home page
// and up to 12 main pages (robots.txt respected, same UA as the site scan), and turns what it saw into findings: the page,
// the line it saw, why it matters (with a link to the search service's own words) and the exact fix, ready to paste.
// No score out of thin air: every check is listed as passed or failed, findings are sorted by effect, and nothing here
// promises that an assistant will name the site. Fixes built from the site's own words are marked as suggestions.
// Used by the site scan (count and top three, free), the $19 exit-plan pack (PDF section and ready-to-paste files) and
// the ritekit.com sample. No model is called; nothing about a visitor is kept.

export const GEO_VERSION = '0.1.0';
const UA = 'ScriptsoldScan/0.1 (+https://scriptsold.com/scan/; reads up to 13 pages, respects robots.txt)';
const OUR_AGENTS = ['scriptsoldscan', 'scriptsold'];
export const MAX_PAGES = 12;
const MAX_HTML = 1_500_000;
const SLOW_MS = 800;

// The links each "why" points to: the services' own pages (checked 2026-12-23).
export const WHY = {
  openai: 'https://developers.openai.com/api/docs/bots',
  anthropic: 'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
  perplexity: 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers',
  googleCrawlers: 'https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers',
  bing: 'https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0',
  apple: 'https://support.apple.com/en-us/119829',
  aiFeatures: 'https://developers.google.com/search/docs/fundamentals/ai-optimization-guide',
  js: 'https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics',
  title: 'https://developers.google.com/search/docs/appearance/title-link',
  headings: 'https://developers.google.com/search/docs/fundamentals/seo-starter-guide',
  helpful: 'https://developers.google.com/search/docs/fundamentals/creating-helpful-content',
  org: 'https://developers.google.com/search/docs/appearance/structured-data/organization',
  sd: 'https://developers.google.com/search/docs/appearance/structured-data/sd-policies',
  canonical: 'https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls',
  noindex: 'https://developers.google.com/search/docs/crawling-indexing/block-indexing',
  ttfb: 'https://web.dev/articles/ttfb',
  sitemap: 'https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap',
  links: 'https://developers.google.com/search/docs/crawling-indexing/links-crawlable',
  llms: 'https://llmstxt.org/',
};

// The crawlers that matter for AI answers. search: true = reads pages to answer people now (blocking it keeps the site
// out of those answers); false = collects text for training (blocking it is a choice, reported, never a failure).
export const CRAWLERS = [
  { name: 'OAI-SearchBot', owner: 'OpenAI', search: true, why: 'ChatGPT search', link: WHY.openai, ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.3; +https://openai.com/searchbot' },
  { name: 'ChatGPT-User', owner: 'OpenAI', search: true, why: 'pages ChatGPT opens when a person asks', link: WHY.openai },
  { name: 'GPTBot', owner: 'OpenAI', search: false, why: 'training OpenAI models', link: WHY.openai, ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.3; +https://openai.com/gptbot' },
  { name: 'Claude-SearchBot', owner: 'Anthropic', search: true, why: 'Claude search results', link: WHY.anthropic },
  { name: 'Claude-User', owner: 'Anthropic', search: true, why: 'pages Claude opens when a person asks', link: WHY.anthropic },
  { name: 'ClaudeBot', owner: 'Anthropic', search: false, why: 'training Anthropic models', link: WHY.anthropic, ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)' },
  { name: 'PerplexityBot', owner: 'Perplexity', search: true, why: 'Perplexity answers', link: WHY.perplexity, ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)' },
  { name: 'Googlebot', owner: 'Google', search: true, why: 'Google Search, including AI Overviews and AI Mode', link: WHY.aiFeatures },
  { name: 'Google-Extended', owner: 'Google', search: false, why: 'Gemini training and grounding (not Google Search)', link: WHY.googleCrawlers },
  { name: 'Bingbot', owner: 'Microsoft', search: true, why: 'Bing and Copilot answers', link: WHY.bing },
  { name: 'Applebot-Extended', owner: 'Apple', search: false, why: 'training Apple models (not Siri or Spotlight results)', link: WHY.apple },
];

const EFFECT = { 3: 'High', 2: 'Medium', 1: 'Low' };
const SOCIAL = /^(?:www\.)?(?:twitter\.com|x\.com|linkedin\.com|facebook\.com|instagram\.com|youtube\.com|github\.com|tiktok\.com|threads\.net|bsky\.app|mastodon\.social|pinterest\.com)$/i;
const NOT_PAGE = /\.(?:jpe?g|png|gif|webp|svg|ico|pdf|zip|gz|mp4|mp3|webm|css|js|mjs|json|xml|txt|woff2?|ttf|eot)(?:\?|$)/i;

// ---- robots.txt, for a named agent: the most specific group (its token) else "*", longest rule wins, Allow on a tie ----
export function robotsGroups(text) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  let n = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    n += 1;
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [], line: n }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ allow: key === 'allow', path: val, line: n, text: raw.trim() });
    }
  }
  return groups;
}
// -> { allowed, rule: {text,line} | null, group: 'own'|'*'|'none' }
export function robotsFor(text, agent, path = '/') {
  const groups = robotsGroups(text);
  const a = agent.toLowerCase();
  const own = groups.filter((g) => g.agents.includes(a));
  const pick = own.length ? own : groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const g of pick) {
    for (const r of g.rules) {
      if (!r.path) continue;
      const re = new RegExp(`^${r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`);
      if (!re.test(path)) continue;
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
  }
  return { allowed: !best || best.allow, rule: best ? { text: best.text, line: best.line } : null, group: own.length ? 'own' : pick.length ? '*' : 'none' };
}
const weMay = (robots, path) => OUR_AGENTS.some((a) => robotsFor(robots, a, path).group === 'own') ? OUR_AGENTS.every((a) => robotsFor(robots, a, path).allowed) : robotsFor(robots, 'scriptsoldscan', path).allowed;

// ---- HTML reading (no scripts run: what a crawler that does not run scripts sees) ----
const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(2).find((x) => x !== undefined) ?? null;
const decode = (s) => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&[lr]squo;/g, "'").replace(/&[lr]dquo;/g, '"').replace(/&hellip;/g, '…').replace(/&copy;/g, '©').replace(/&reg;/g, '®').replace(/&trade;/g, '™').replace(/&#0*39;|&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => { const c = parseInt(h, 16); return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : ' '; }).replace(/&#(\d+);/g, (_, d) => { const c = Number(d); return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : ' '; });
const textOf = (html) => decode(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const words = (s) => (String(s || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const cut = (s, n = 160) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

function metaOf(html, key) {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const k = (attr(m[0], 'name') || attr(m[0], 'property') || '').toLowerCase();
    if (k === key) return { value: decode(attr(m[0], 'content') || '').trim(), tag: m[0] };
  }
  return null;
}
function linkRel(html, rel) {
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) if ((attr(m[0], 'rel') || '').toLowerCase().split(/\s+/).includes(rel)) return { href: attr(m[0], 'href'), tag: m[0] };
  return null;
}
export function jsonLdOf(html) {
  const out = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    const raw = m[1].trim();
    try {
      const v = JSON.parse(raw);
      const flat = (x) => (Array.isArray(x) ? x.flatMap(flat) : x && typeof x === 'object' ? [x, ...(Array.isArray(x['@graph']) ? x['@graph'].flatMap(flat) : [])] : []);
      out.push({ ok: true, items: flat(v), raw });
    } catch (e) { out.push({ ok: false, error: String(e.message || e).slice(0, 120), raw: raw.slice(0, 160) }); }
  }
  return out;
}
const typesOf = (it) => [].concat(it['@type'] || []).map((t) => String(t).toLowerCase());

/** One page -> what the checks need. */
export function readPage(html, pageUrl) {
  const head = (/<head\b[\s\S]*?<\/head>/i.exec(html) || [''])[0];
  const bodyRaw = (/<body\b[\s\S]*$/i.exec(html) || [html])[0];
  const noScript = bodyRaw.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ');
  const main = noScript.replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  const title = textOf((/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head || html) || [])[1] || '');
  const h1s = [...noScript.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => textOf(m[1])).filter((t, i, a) => t || a.length === 1);
  const afterH1 = (() => { const i = main.search(/<\/h1>/i); return i >= 0 ? main.slice(i) : main; })();
  const paras = [...afterH1.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => textOf(m[1])).filter(Boolean);
  const firstPara = paras.find((p) => words(p) >= 8) || '';
  const bodyText = textOf(noScript);
  const mainText = textOf(main);
  const scripts = (html.match(/<script\b/gi) || []).length;
  const ld = jsonLdOf(html);
  const items = ld.filter((b) => b.ok).flatMap((b) => b.items);
  const dates = [];
  for (const it of items) for (const k of ['dateModified', 'datePublished']) if (typeof it[k] === 'string' && /^\d{4}-\d{2}-\d{2}/.test(it[k])) dates.push({ date: it[k].slice(0, 10), from: `JSON-LD ${k}` });
  for (const k of ['article:modified_time', 'article:published_time', 'og:updated_time']) { const m = metaOf(html, k); if (m && /^\d{4}-\d{2}-\d{2}/.test(m.value)) dates.push({ date: m.value.slice(0, 10), from: `<meta property="${k}">` }); }
  for (const m of main.matchAll(/<time\b[^>]*datetime\s*=\s*["'](\d{4}-\d{2}-\d{2})/gi)) dates.push({ date: m[1], from: '<time datetime>' });
  const host = new URL(pageUrl).hostname.replace(/^www\./, '');
  const links = [];
  for (const m of noScript.matchAll(/<a\b[^>]*>/gi)) {
    const href = attr(m[0], 'href');
    if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
    try { const u = new URL(decode(href), pageUrl); if (/^https?:$/.test(u.protocol)) { u.hash = ''; links.push(u.toString()); } } catch { /* not an address */ }
  }
  const outside = [...new Set([...main.matchAll(/<a\b[^>]*>/gi)].map((m) => attr(m[0], 'href')).filter(Boolean).map((h) => { try { return new URL(decode(h), pageUrl); } catch { return null; } }).filter((u) => u && /^https?:$/.test(u.protocol) && u.hostname.replace(/^www\./, '') !== host && !SOCIAL.test(u.hostname)).map((u) => u.hostname))];
  const robotsMeta = [metaOf(html, 'robots'), metaOf(html, 'googlebot')].filter(Boolean);
  const canon = linkRel(head || html, 'canonical');
  return {
    url: pageUrl,
    title,
    h1s,
    firstPara,
    paraWords: words(firstPara),
    bodyWords: words(bodyText),
    mainWords: words(mainText),
    scripts,
    emptyRoot: /<div\b[^>]*\bid\s*=\s*["'](?:root|app|__next|__nuxt|svelte)["'][^>]*>\s*<\/div>/i.test(html),
    description: metaOf(html, 'description')?.value || '',
    siteName: metaOf(html, 'og:site_name')?.value || '',
    ogImage: metaOf(html, 'og:image')?.value || '',
    isArticle: /^article$/i.test(metaOf(html, 'og:type')?.value || '') || items.some((it) => typesOf(it).some((t) => /^(article|blogposting|newsarticle|techarticle)$/.test(t))),
    author: metaOf(html, 'author')?.value || '',
    canonical: canon?.href ? (() => { try { return new URL(decode(canon.href), pageUrl).toString(); } catch { return null; } })() : null,
    canonicalTag: canon?.tag || '',
    noindex: robotsMeta.find((m) => /noindex/i.test(m.value))?.tag || '',
    ld,
    ldItems: items,
    dates,
    lists: (main.match(/<(ul|ol|table|dl)\b/gi) || []).length,
    links: [...new Set(links)],
    outside,
    icons: [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).filter((t) => /icon/i.test(attr(t, 'rel') || '')).map((t) => ({ href: attr(t, 'href'), sizes: attr(t, 'sizes') || '' })),
    social: [...new Set(links.filter((l) => { try { const u = new URL(l); return SOCIAL.test(u.hostname) && u.pathname.length > 1; } catch { return false; } }))].slice(0, 8),
  };
}

// ---- fetching ----
async function get(ctx, url, { ua = UA, limit = MAX_HTML } = {}) {
  let current = url;
  const t0 = Date.now();
  for (let hop = 0; hop < 4; hop += 1) {
    let r;
    try { r = await ctx.fetch(current, { redirect: 'manual', headers: { 'user-agent': ua, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(10000) }); } catch { return { error: 'no answer within 10 seconds' }; }
    const ms = Date.now() - t0;
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      const next = new URL(r.headers.get('location'), current);
      if (!/^https?:$/.test(next.protocol)) return { error: 'redirects to a non-web address' };
      current = next.toString();
      continue;
    }
    const text = (await r.text()).slice(0, limit);
    return { status: r.status, headers: r.headers, text, finalUrl: current, ms };
  }
  return { error: 'too many redirects' };
}
const challenge = (r) => Boolean(r && (r.status === 403 || r.status === 429 || r.status === 503 || /<title>\s*(?:just a moment|attention required|access denied)/i.test(r.text || '')));

export function sitemapUrls(xml) {
  const locs = [...String(xml || '').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>(?:\s*<lastmod>\s*([^<\s]+)\s*<\/lastmod>)?/gi)].map((m) => ({ loc: decode(m[1]), lastmod: m[2] || null }));
  return { index: /<sitemapindex\b/i.test(xml), locs };
}
// The pages to read: the shallowest same-site pages from the sitemap, else from the home page's links.
export function pickPages(candidates, origin, robots, max = MAX_PAGES) {
  const host = new URL(origin).hostname.replace(/^www\./, '');
  const seen = new Set();
  const ok = [];
  for (const c of candidates) {
    let u;
    try { u = new URL(c); } catch { continue; }
    if (u.hostname.replace(/^www\./, '') !== host || NOT_PAGE.test(u.pathname) || !/^https?:$/.test(u.protocol)) continue;
    u.hash = '';
    u.search = '';
    const key = u.pathname.replace(/\/$/, '') || '/';
    if (key === '/' || seen.has(key) || !weMay(robots, u.pathname)) continue;
    if (/\/(wp-admin|admin|account|login|signin|sign-in|signup|cart|checkout|user|tag|author|feed)\b/i.test(u.pathname)) continue;
    seen.add(key);
    ok.push({ url: u.toString(), depth: key.split('/').length });
  }
  return ok.sort((a, b) => a.depth - b.depth).slice(0, max).map((x) => x.url);
}

// ---- the check ----
/** -> { version, domain, origin, checked_at, pages:[...], crawlers:[...], checks:[{id,label,passed,detail}], findings:[...], llms_txt } */
export async function geoCheck(ctx, startUrl, { maxPages = MAX_PAGES, firewall = true } = {}) {
  const now = ctx.now ? ctx.now() : Date.now();
  const start = new URL(startUrl);
  const origin = start.origin;
  const domain = start.hostname.replace(/^www\./, '');
  const robotsRes = await get(ctx, `${origin}/robots.txt`, { limit: 300000 });
  const robots = robotsRes.status === 200 && !/<html/i.test(robotsRes.text || '') ? robotsRes.text : '';
  if (!weMay(robots, '/')) return { refused: 'robots', message: 'This site\'s robots.txt asks robots not to read its home page, so we did not.' };
  const home = await get(ctx, `${origin}/`);
  if (home.error) return { refused: 'fetch', message: `The home page: ${home.error}.` };
  if (home.status >= 400) return { refused: 'fetch', message: `The home page answered ${home.status}.` };
  const homeUrl = home.finalUrl;
  const homePage = readPage(home.text, homeUrl);
  // sitemap: robots "Sitemap:" lines, else /sitemap.xml; one level of index followed
  const smLines = [...robots.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]);
  let sitemapAt = smLines[0] || `${new URL(homeUrl).origin}/sitemap.xml`;
  let sm = await get(ctx, sitemapAt, { limit: 3_000_000 });
  let parsed = sm.status === 200 ? sitemapUrls(sm.text) : { index: false, locs: [] };
  if (parsed.index && parsed.locs.length) {
    const child = parsed.locs.find((l) => /page|post|main|default|sitemap-0|sitemap1/i.test(l.loc)) || parsed.locs[0];
    sitemapAt = child.loc;
    sm = await get(ctx, child.loc, { limit: 3_000_000 });
    parsed = sm.status === 200 ? sitemapUrls(sm.text) : { index: false, locs: [] };
  }
  const sitemapFound = parsed.locs.length > 0;
  const urls = pickPages(sitemapFound ? parsed.locs.map((l) => l.loc) : homePage.links, homeUrl, robots, maxPages);
  const pages = [{ ...homePage, status: home.status, ms: home.ms, xRobots: home.headers.get('x-robots-tag') || '' }];
  const fetched = await Promise.all(urls.map(async (u) => { const r = await get(ctx, u); return r.error || r.status >= 400 || !/html/i.test(r.headers.get('content-type') || 'text/html') ? { url: u, failed: r.error || `answered ${r.status}` } : { ...readPage(r.text, r.finalUrl), status: r.status, ms: r.ms, xRobots: r.headers.get('x-robots-tag') || '' }; }));
  pages.push(...fetched.filter((p) => !p.failed));
  const failedPages = fetched.filter((p) => p.failed);
  // a second home request for the speed sample, and the firewall test with the crawlers' own names
  const again = await get(ctx, `${origin}/`);
  const firstAnswerMs = Math.min(home.ms, again.ms || Infinity);
  const crawlers = [];
  for (const c of CRAWLERS) {
    const r = robotsFor(robots, c.name, '/');
    crawlers.push({ name: c.name, owner: c.owner, search: c.search, why: c.why, link: c.link, robots: r.allowed ? 'allowed' : 'blocked', rule: r.rule, group: r.group, firewall: 'not tested' });
  }
  if (firewall) {
    await Promise.all(crawlers.map(async (cw) => {
      const c = CRAWLERS.find((x) => x.name === cw.name);
      if (!c.ua || cw.robots !== 'allowed') return;
      const r = await get(ctx, `${origin}/`, { ua: c.ua, limit: 20000 });
      cw.firewall = r.error ? 'no answer' : challenge(r) && !challenge(home) ? `refused (HTTP ${r.status})` : 'answered';
    }));
  }
  const llms = await get(ctx, `${origin}/llms.txt`, { limit: 20000 });
  const llmsTxt = llms.status === 200 && !/<html/i.test(llms.text || '') && /\S/.test(llms.text || '');
  const result = { version: GEO_VERSION, domain, origin, checked_at: new Date(now).toISOString(), robots_found: Boolean(robots), sitemap: sitemapFound ? sitemapAt : null, sitemap_count: parsed.locs.length, pages: pages.map((p) => ({ url: p.url, title: p.title, words: p.bodyWords })), pages_failed: failedPages, first_answer_ms: firstAnswerMs, crawlers, llms_txt: llmsTxt };
  Object.assign(result, judge({ pages, crawlers, robots, parsed, homeUrl, firstAnswerMs, llmsTxt, now, sitemapFound, failedPages }));
  return result;
}

// Pure: what was seen -> checks and findings. Exported for the tests.
export function judge({ pages, crawlers, robots, parsed, homeUrl, firstAnswerMs, llmsTxt, now, sitemapFound, failedPages = [] }) {
  const checks = [];
  const findings = [];
  const check = (id, label, passed, detail) => checks.push({ id, label, passed, detail });
  const add = (f) => findings.push({ suggestion: false, paste: '', ...f, effect_word: EFFECT[f.effect] });
  const home = pages[0];
  const host = new URL(homeUrl).hostname.replace(/^www\./, '');
  const n = pages.length;
  const list = (ps) => ps.map((p) => p.url);

  // 1. crawlers
  const searchBlocked = crawlers.filter((c) => c.search && c.robots === 'blocked');
  check('crawlers-robots', 'AI search crawlers may read the site (robots.txt)', !searchBlocked.length, searchBlocked.length ? `blocked: ${searchBlocked.map((c) => c.name).join(', ')}` : `${crawlers.filter((c) => c.search).length} search crawlers allowed`);
  for (const c of searchBlocked) {
    add({ id: `robots-${c.name.toLowerCase()}`, effect: 3, title: `robots.txt blocks ${c.name} (${c.owner})`, page: `${new URL(homeUrl).origin}/robots.txt`, line: c.rule ? `line ${c.rule.line}: ${c.rule.text}${c.group === '*' ? ' (in the User-agent: * group)' : ''}` : '', why: `${c.name} reads pages for ${c.why}. A page it may not read cannot be used in those answers.`, why_url: c.link, fix: `Add this group to robots.txt (a group naming ${c.name} overrides the * group for it):`, paste: `User-agent: ${c.name}\nAllow: /` });
  }
  const walled = crawlers.filter((c) => c.robots === 'allowed' && /^refused/.test(c.firewall));
  check('crawlers-firewall', 'The firewall answers requests that name an AI crawler', !walled.length, walled.length ? walled.map((c) => `${c.name}: ${c.firewall}`).join('; ') : `${crawlers.filter((c) => c.firewall === 'answered').length} tested, all answered`);
  for (const c of walled) {
    add({ id: `firewall-${c.name.toLowerCase()}`, effect: c.search ? 3 : 1, title: `${c.firewall.replace('refused', 'The site refused')} a request naming itself ${c.name}, although robots.txt allows it`, page: `${new URL(homeUrl).origin}/`, line: `the same page answered a normal request with HTTP ${home.status}`, why: `${c.name} reads pages for ${c.why}. Our request came from Cloudflare's network, not ${c.owner}'s published addresses; a firewall that checks those addresses may still let the real crawler in, so check its log or bot settings.`, why_url: c.link, fix: c.search ? `In your firewall or CDN bot settings, allow ${c.name} (verified bots), or turn off the rule that blocks AI crawlers for search crawlers.` : `${c.name} is a training crawler: blocking it is your choice and does not keep you out of search answers.` });
  }
  const trainingBlocked = crawlers.filter((c) => !c.search && c.robots === 'blocked');
  if (trainingBlocked.length) check('crawlers-training', 'Training crawlers (your choice, not a failure)', true, `blocked by robots.txt: ${trainingBlocked.map((c) => c.name).join(', ')}`);

  // 2. text without scripts
  const thin = pages.filter((p) => p.bodyWords < 100);
  check('text', 'The text is in the page without running scripts', !thin.length, thin.length ? `${thin.length} of ${n} pages have under 100 words without scripts` : `${n} pages read, each has its text in the HTML`);
  if (thin.length) add({ id: 'text-js', effect: 3, title: `${thin.length} of ${n} pages show almost no text until scripts run`, pages: list(thin), line: thin.map((p) => `${p.url}: ${p.bodyWords} words in the HTML, ${p.scripts} script tags${p.emptyRoot ? ', an empty app root' : ''}`).join('\n'), why: 'Google renders scripts, but most AI crawlers read the HTML as it arrives. Text that only appears after scripts run is invisible to them.', why_url: WHY.js, fix: 'Serve the text in the HTML: server-side rendering or prerendering (for example the framework\'s static export), or at least the heading and first paragraphs in the HTML.' });

  // 3. title and one H1
  const noTitle = pages.filter((p) => !p.title);
  check('title', 'Every page has a title', !noTitle.length, noTitle.length ? `${noTitle.length} without` : `${n} of ${n}`);
  if (noTitle.length) add({ id: 'title', effect: 2, title: `${noTitle.length} page${noTitle.length === 1 ? ' has' : 's have'} no <title>`, pages: list(noTitle), line: '<title> missing or empty', why: 'The title is the name a search service shows and cites for the page.', why_url: WHY.title, fix: 'Give each page a <title> that says what the page is, in your own words.' });
  const h1bad = pages.filter((p) => p.bodyWords >= 100 && p.h1s.length !== 1);
  check('h1', 'One clear H1 per page', !h1bad.length, h1bad.length ? h1bad.map((p) => `${p.url}: ${p.h1s.length} H1`).join('; ') : `${n - thin.length} pages with text, each one H1`);
  if (h1bad.length) add({ id: 'h1', effect: 2, title: `${h1bad.length} page${h1bad.length === 1 ? ' has' : 's have'} no H1 or more than one`, pages: list(h1bad), line: h1bad.map((p) => `${p.url}: ${p.h1s.length ? p.h1s.map((h) => `<h1>${cut(h, 60)}</h1>`).join(' + ') : 'no <h1>'}`).join('\n'), why: 'One main heading tells a reader, and a machine, what the page is about.', why_url: WHY.headings, fix: 'Keep exactly one <h1> per page, saying the page\'s subject; turn the others into <h2>.' });

  // 4. an answer in the first lines
  const noLead = pages.filter((p) => p.bodyWords >= 100 && !p.firstPara);
  check('lead', 'A plain opening paragraph after the main heading (a sentence of 8 words or more)', !noLead.length, noLead.length ? `${noLead.length} of ${n} pages without` : 'every page with text has one');
  if (noLead.length) {
    const s = noLead.map((p) => `${p.url}\n${p.description ? `Suggested opening paragraph (your own meta description, check it reads as an answer): ${p.description}` : 'No meta description to build one from: write one or two sentences that answer "what is this and who is it for".'}`).join('\n\n');
    add({ id: 'lead', effect: 2, title: `${noLead.length} page${noLead.length === 1 ? ' does' : 's do'} not open with a plain paragraph`, pages: list(noLead), line: noLead.map((p) => `${p.url}: no <p> of 8 words or more after the ${p.h1s.length ? 'H1' : 'start of the page'}`).join('\n'), why: 'Answers are built from passages. A page that says what it is in its first sentences gives a search service a passage it can quote.', why_url: WHY.helpful, fix: 'Start each page, right under the H1, with one or two sentences that say what it is and for whom. Suggestions from your own words are in the file below.', paste: s, suggestion: true });
  }

  // 5. dates and sources
  const longPages = pages.slice(1).filter((p) => p.mainWords >= 300);   // the home page is not an article
  const posts = pages.slice(1).filter((p) => p.isArticle);               // only articles are expected to carry a date
  const undated = posts.filter((p) => !p.dates.length);
  check('dates', 'Articles carry a machine-readable date', !undated.length, posts.length ? `${posts.length - undated.length} of ${posts.length} articles` : 'no article among the pages read');
  if (undated.length) add({ id: 'dates', effect: 1, title: `${undated.length} article${undated.length === 1 ? ' carries' : 's carry'} no date`, pages: list(undated), line: 'no dateModified, datePublished, article:modified_time or <time datetime>', why: 'A date lets a reader, and a search service, see how current a fact is.', why_url: WHY.helpful, fix: 'Show when the page was last updated, and put it in the page as <time datetime="YYYY-MM-DD">, or as dateModified in its JSON-LD.' });
  const longPosts = posts.filter((p) => p.mainWords >= 300);
  const unsourced = longPosts.filter((p) => !p.outside.length);
  check('sources', 'Articles of 300+ words link to an outside source', !unsourced.length, longPosts.length ? `${longPosts.length - unsourced.length} of ${longPosts.length}` : 'no article of 300+ words among the pages read');
  if (unsourced.length) add({ id: 'sources', effect: 1, title: `${unsourced.length} article${unsourced.length === 1 ? ' links' : 's link'} to no outside source`, pages: list(unsourced), line: 'no link to another site in the main text (social profiles not counted)', why: 'Facts with a named, linked source are easier to trust and to check.', why_url: WHY.helpful, fix: 'Where a page states a figure or a claim, link the source it came from.' });

  // 6. identity: who is behind the site
  const allItems = pages.flatMap((p) => p.ldItems);
  const org = allItems.find((it) => typesOf(it).some((t) => ['organization', 'corporation', 'localbusiness', 'onlinestore', 'onlinebusiness', 'person', 'store', 'ngo'].includes(t) || t.endsWith('business')) && it.name);
  check('identity', 'The site says who is behind it (Organization or Person JSON-LD)', Boolean(org), org ? `${typesOf(org)[0]}: ${cut(org.name, 60)}` : 'none found');
  if (!org) {
    const name = home.siteName || (home.ldItems.find((i) => typesOf(i).includes('website'))?.name) || home.title.split(/\s+[|·–—-]\s+/).pop().trim() || host;
    const icon = home.icons.sort((a, b) => (parseInt(b.sizes, 10) || 0) - (parseInt(a.sizes, 10) || 0))[0];
    const logo = icon?.href ? new URL(icon.href, homeUrl).toString() : null;
    const ld = { '@context': 'https://schema.org', '@type': 'Organization', name, url: new URL(homeUrl).origin + '/', ...(logo ? { logo } : {}), ...(home.description ? { description: home.description } : {}), ...(home.social.length ? { sameAs: home.social } : {}) };
    add({ id: 'identity', effect: 2, title: 'No Organization or Person data says who runs the site', page: home.url, line: `${home.ld.length} JSON-LD block${home.ld.length === 1 ? '' : 's'} on the home page, none naming the company or person`, why: 'Search services use this to connect the site to the company, its logo and its profiles elsewhere.', why_url: WHY.org, fix: 'Put this in the <head> of the home page. It is built from your own page (name, address, icon, description, profiles linked on it): check every value before you publish it.', paste: `<script type="application/ld+json">\n${JSON.stringify(ld, null, 2)}\n</script>`, suggestion: true });
  }
  const articles = pages.filter((p) => p.ldItems.some((it) => typesOf(it).some((t) => /article|posting|blog/.test(t))));
  const noAuthor = articles.filter((p) => !p.author && !p.ldItems.some((it) => it.author));
  if (articles.length) check('author', 'Articles name their author', !noAuthor.length, `${articles.length - noAuthor.length} of ${articles.length}`);
  if (noAuthor.length) add({ id: 'author', effect: 1, title: `${noAuthor.length} article${noAuthor.length === 1 ? '' : 's'} name no author`, pages: list(noAuthor), line: 'Article JSON-LD without author, and no <meta name="author">', why: 'Who wrote it is part of what makes a page trustworthy.', why_url: WHY.helpful, fix: 'Add "author": {"@type": "Person", "name": "<the writer>"} to the article\'s JSON-LD and show the name on the page.' });

  // 7. structured data that matches the page
  const broken = pages.flatMap((p) => p.ld.filter((b) => !b.ok).map((b) => ({ p, b })));
  const wrongHost = [];
  for (const p of pages) {
    for (const it of p.ldItems) {
      if (typeof it.url !== 'string') continue;
      try { const h = new URL(it.url).hostname.replace(/^www\./, ''); if (h && h !== host && !h.endsWith(`.${host}`) && !host.endsWith(`.${h}`) && typesOf(it).some((t) => ['website', 'webpage'].includes(t))) wrongHost.push({ p, it, h }); } catch { /* relative or odd */ }
    }
  }
  check('sd-valid', 'Structured data (JSON-LD) parses', !broken.length, broken.length ? `${broken.length} block${broken.length === 1 ? '' : 's'} do not parse` : `${pages.reduce((s, p) => s + p.ld.length, 0)} blocks read`);
  if (broken.length) add({ id: 'sd-broken', effect: 2, title: `${broken.length} JSON-LD block${broken.length === 1 ? ' does' : 's do'} not parse`, pages: [...new Set(broken.map((x) => x.p.url))], line: broken.map((x) => `${x.p.url}: ${x.b.error}: ${x.b.raw}`).join('\n'), why: 'A block that does not parse is ignored as a whole.', why_url: WHY.sd, fix: 'Fix the JSON (a trailing comma or an unescaped quote is the usual cause); paste it into https://validator.schema.org/ to see the error.' });
  check('sd-match', 'Structured data names this site', !wrongHost.length, wrongHost.length ? wrongHost.map((x) => `${x.p.url}: url ${x.it.url}`).join('; ') : 'yes');
  if (wrongHost.length) add({ id: 'sd-host', effect: 2, title: 'Structured data names another website as this site', pages: [...new Set(wrongHost.map((x) => x.p.url))], line: wrongHost.map((x) => `${x.p.url}: "@type": "${[].concat(x.it['@type'])[0]}", "url": "${x.it.url}"`).join('\n'), why: 'Structured data must describe the page it is on; a copied template that names another site points search services at the wrong place.', why_url: WHY.sd, fix: `Change "url" to ${new URL(homeUrl).origin}/ (or the page's own address).` });

  // 8. tables and lists
  const flat = pages.filter((p) => p.mainWords >= 500 && !p.lists);
  check('structure', 'Long pages break facts into lists or tables', !flat.length, flat.length ? `${flat.length} pages of 500+ words with none` : 'yes, or no page that long');
  if (flat.length) add({ id: 'structure', effect: 1, title: `${flat.length} page${flat.length === 1 ? ' uses' : 's use'} (500+ words each) no list or table`, pages: list(flat), line: 'no <ul>, <ol>, <table> or <dl> in the main text', why: 'Steps, specs and prices in a list or table are easy to read and to quote correctly.', why_url: WHY.helpful, fix: 'Put steps, features, specs or prices in a list or a table.' });

  // 9. canonical and duplicates
  const noCanon = pages.filter((p) => !p.canonical);
  const offSite = pages.filter((p) => p.canonical && new URL(p.canonical).hostname.replace(/^www\./, '') !== host);
  check('canonical', 'Each page names its canonical address on this site', !noCanon.length && !offSite.length, `${n - noCanon.length} of ${n} name one${offSite.length ? `, ${offSite.length} point to another site` : ''}`);
  if (offSite.length) add({ id: 'canonical-off', effect: 3, title: `${offSite.length} page${offSite.length === 1 ? ' says' : 's say'} its real address is on another site`, pages: list(offSite), line: offSite.map((p) => `${p.url}: ${p.canonicalTag}`).join('\n'), why: 'A canonical on another site tells search services to credit that site instead of this page.', why_url: WHY.canonical, fix: 'Point the canonical at the page\'s own address on this site.' });
  if (noCanon.length) add({ id: 'canonical', effect: 1, title: `${noCanon.length} of ${n} pages name no canonical address`, pages: list(noCanon), line: 'no <link rel="canonical">', why: 'Without it, copies of a page (with and without www, with tracking parameters) compete with each other.', why_url: WHY.canonical, fix: 'Add to each page\'s <head>: <link rel="canonical" href="<the page\'s own full address>">', paste: noCanon.map((p) => `${p.url}\n<link rel="canonical" href="${p.url.split('?')[0]}">`).join('\n\n') });
  const byTitle = new Map();
  for (const p of pages) if (p.title) byTitle.set(p.title, [...(byTitle.get(p.title) || []), p]);
  const dup = [...byTitle.entries()].filter(([, ps]) => ps.length > 1);
  check('titles-unique', 'Titles are different from page to page', !dup.length, dup.length ? `${dup.reduce((s, [, ps]) => s + ps.length, 0)} pages share ${dup.length} title${dup.length === 1 ? '' : 's'}` : `${byTitle.size} different titles`);
  if (dup.length) add({ id: 'titles-dup', effect: 2, title: `${dup.reduce((s, [, ps]) => s + ps.length, 0)} pages share the same title`, pages: dup.flatMap(([, ps]) => list(ps)), line: dup.map(([t, ps]) => `"${cut(t, 80)}" on ${ps.length} pages`).join('\n'), why: 'Pages with the same name look like duplicates; a search service may pick one and drop the others.', why_url: WHY.title, fix: 'Give each page a title that names its own subject.' });
  const noindexed = pages.filter((p) => p.noindex || /noindex/i.test(p.xRobots || ''));
  check('indexable', 'Pages may be shown in search (no noindex)', !noindexed.length, noindexed.length ? `${noindexed.length} carry noindex` : 'yes');
  if (noindexed.length) add({ id: 'noindex', effect: 3, title: `${noindexed.length} page${noindexed.length === 1 ? ' carries' : 's carry'} noindex${sitemapFound ? ' although the sitemap lists it' : ''}`, pages: list(noindexed), line: noindexed.map((p) => `${p.url}: ${p.noindex || `X-Robots-Tag: ${p.xRobots}`}`).join('\n'), why: 'noindex keeps the page out of Google Search and so out of AI Overviews built on it.', why_url: WHY.noindex, fix: 'Remove noindex from pages you want found; take pages you do want hidden out of the sitemap.' });

  // 10. speed of the first answer
  check('speed', `The home page starts answering within ${SLOW_MS} ms`, firstAnswerMs <= SLOW_MS, `${Math.round(firstAnswerMs)} ms (the faster of two requests from our checker)`);
  if (firstAnswerMs > SLOW_MS) add({ id: 'speed', effect: 1, title: `The home page took ${Math.round(firstAnswerMs)} ms to start answering`, page: home.url, line: `the faster of two requests: ${Math.round(firstAnswerMs)} ms to the first byte`, why: 'web.dev counts 0.8 seconds or less to the first byte as good. A crawler with a time limit, and a person, wait for it.', why_url: WHY.ttfb, fix: 'Cache the HTML at the edge (a CDN page rule or static export), or find the slow step in the server.' });

  // 11. freshness
  const dates = [...pages.flatMap((p) => p.dates.map((d) => d.date)), ...parsed.locs.map((l) => (l.lastmod || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))].filter((d) => Date.parse(d) <= now + 86400000);
  const newest = dates.sort().pop() || null;
  const ageDays = newest ? Math.floor((now - Date.parse(newest)) / 86400000) : null;
  check('fresh', 'Something on the site was updated in the last year', newest ? ageDays <= 365 : false, newest ? `newest date seen ${newest}` : 'no date in the pages or the sitemap');
  if (newest && ageDays > 365) add({ id: 'fresh', effect: 1, title: `The newest date anywhere we read is ${newest}`, page: home.url, line: `newest of ${dates.length + 1} dates in the pages and the sitemap's lastmod`, why: 'Services that answer about current facts prefer pages that show they are kept up to date.', why_url: WHY.helpful, fix: 'Update the pages whose facts changed, and let the sitemap\'s lastmod follow real changes only.' });

  // 12. sitemap and pages nobody links to
  check('sitemap', 'A sitemap lists the pages', sitemapFound, sitemapFound ? `${parsed.locs.length} addresses` : 'none at robots.txt Sitemap: or /sitemap.xml');
  if (!sitemapFound) add({ id: 'sitemap', effect: 1, title: 'No sitemap found', page: `${new URL(homeUrl).origin}/robots.txt`, line: robots ? 'robots.txt has no Sitemap: line and /sitemap.xml does not answer' : 'no robots.txt and no /sitemap.xml', why: 'A sitemap tells crawlers which pages exist and when they changed.', why_url: WHY.sitemap, fix: 'Publish a sitemap (most site builders make one) and add a line to robots.txt:', paste: `Sitemap: ${new URL(homeUrl).origin}/sitemap.xml` });
  const dead = sitemapFound ? failedPages : [];
  if (sitemapFound) check('sitemap-live', 'The sitemap pages we opened answer', !dead.length, dead.length ? `${dead.length} did not` : 'all answered');
  if (dead.length) add({ id: 'sitemap-dead', effect: 2, title: `The sitemap lists ${dead.length} page${dead.length === 1 ? '' : 's'} that ${dead.length === 1 ? 'does' : 'do'} not answer`, pages: dead.map((p) => p.url), line: dead.map((p) => `${p.url}: ${p.failed}`).join('\n'), why: 'Crawlers that follow the sitemap find dead pages, and a sitemap with dead entries is trusted less.', why_url: WHY.sitemap, fix: 'Take these addresses out of the sitemap, or bring the pages back (or redirect them to the page that replaced them).' });
  if (sitemapFound) {
    const linked = new Set(pages.flatMap((p) => p.links).map((l) => l.replace(/[?#].*$/, '').replace(/\/$/, '')));
    const read = new Set([...pages, ...failedPages].map((p) => p.url.replace(/\/$/, '')));
    const orphans = parsed.locs.map((l) => l.loc).filter((u) => { try { return new URL(u).hostname.replace(/^www\./, '') === host; } catch { return false; } }).map((u) => u.replace(/\/$/, '')).filter((u) => !linked.has(u) && !read.has(u) && !NOT_PAGE.test(u));
    // Not judged as a failure: pages deeper than the ones read may link to them, so this is a count, never a finding.
    check('orphans', `Sitemap pages are linked from the ${n} pages read`, orphans.length === 0 ? true : null, orphans.length ? `${orphans.length} of ${parsed.locs.length} not linked from them; deeper pages, not read, may link to them (${WHY.links})` : 'all linked');
  }

  // llms.txt: optional, reported honestly
  check('llms', 'llms.txt (optional)', true, llmsTxt ? 'present (optional: Google Search says it does not use it)' : 'absent: optional. Google Search says it does not use llms.txt files, and no other large search service has said it does.');

  findings.sort((a, b) => b.effect - a.effect || (b.pages?.length || 1) - (a.pages?.length || 1));
  return { checks, findings, passed: checks.filter((c) => c.passed).length, failed: checks.filter((c) => c.passed === false).length };
}

// ---- outputs ----
const pagesOf = (f) => (f.pages && f.pages.length ? f.pages : f.page ? [f.page] : []);
export const LLMS_NOTE = `llms.txt is optional. Google's guide on AI in Search (read 2026-12-23) lists "LLMS.txt files and other special markup" under things you can ignore, as Google Search does not use them (${WHY.aiFeatures}); no other large search service has said it uses the file.`;
export const NO_PROMISE = 'These checks show what AI search services can read and what they need to trust a page. No check can make an assistant name your site: that depends on the question and on other sites too.';

/** The four ready-to-paste files for the pack (flat names, as the pack wants). */
export function geoFiles(g) {
  if (!g || !g.findings) return [];
  const head = `AI-search readiness: ${g.domain}, read ${g.checked_at.slice(0, 16).replace('T', ' ')} UTC (${g.pages.length} pages). ${g.passed} checks passed, ${g.failed} failed.`;
  const txt = [head, '', NO_PROMISE, '', ...g.findings.flatMap((f, i) => [
    `${i + 1}. [${f.effect_word}] ${f.title}${f.suggestion ? ' (a suggestion built from your own words: check it)' : ''}`,
    ...pagesOf(f).slice(0, 12).map((p) => `   Page: ${p}`),
    ...(f.line ? f.line.split('\n').slice(0, 12).map((l) => `   Seen: ${l}`) : []),
    `   Why: ${f.why} (${f.why_url})`,
    `   Fix: ${f.fix}`,
    ...(f.paste ? ['   Paste:', ...f.paste.split('\n').map((l) => `     ${l}`)] : []),
    '',
  ]), 'Checks', ...g.checks.map((c) => `  [${c.passed ? 'passed' : c.passed === null ? 'not judged' : 'FAILED'}] ${c.label}: ${c.detail}`), '', 'AI crawlers', ...g.crawlers.map((c) => `  ${c.name} (${c.owner}, ${c.why}): robots.txt ${c.robots}${c.rule ? ` by "${c.rule.text}"` : ''}; firewall ${c.firewall}`), '', LLMS_NOTE, ''].join('\r\n');
  const files = [{ name: 'ai-search-findings.txt', data: txt }];
  const robots = g.findings.filter((f) => f.id.startsWith('robots-') || f.id === 'sitemap').map((f) => f.paste).filter(Boolean);
  if (robots.length) files.push({ name: 'ai-search-robots.txt', data: `# Lines to add to ${g.origin}/robots.txt (row by row as found by the check of ${g.checked_at.slice(0, 10)}).\r\n# A group naming a crawler overrides the "User-agent: *" group for that crawler.\r\n\r\n${robots.join('\r\n\r\n')}\r\n` });
  const org = g.findings.find((f) => f.id === 'identity');
  if (org) files.push({ name: 'ai-search-organization.html', data: `<!-- A suggestion built from ${g.domain}'s own home page: check every value, then paste into the <head>. -->\r\n${org.paste.replace(/\n/g, '\r\n')}\r\n` });
  const lead = g.findings.find((f) => f.id === 'lead');
  if (lead) files.push({ name: 'ai-search-first-lines.txt', data: `Suggested opening paragraphs, from each page's own meta description (suggestions: rewrite them in your voice).\r\n\r\n${lead.paste.replace(/\n/g, '\r\n')}\r\n` });
  return files;
}

/** PDF blocks for the report (same block shape as company-report.js reportBlocks). */
export function geoBlocks(g) {
  if (!g || !g.findings) return [];
  const b = [
    { text: 'AI search readiness', size: 14, bold: true, gap: 4 },
    { text: `${g.domain}: read ${g.checked_at.slice(0, 10)}, home page and ${g.pages.length - 1} more pages. ${g.passed} checks passed, ${g.failed} failed, ${g.findings.length} finding${g.findings.length === 1 ? '' : 's'} below, most effect first. Ready-to-paste fixes are in the ai-search files of this zip.`, size: 9, gap: 3 },
    { text: NO_PROMISE, size: 8, gap: 6 },
  ];
  g.findings.forEach((f, i) => {
    b.push({ text: `${i + 1}. [${f.effect_word}] ${f.title}`, size: 10, bold: true, gap: 1 });
    const ps = pagesOf(f);
    if (ps.length) b.push({ text: `Page${ps.length === 1 ? '' : 's'}: ${ps.slice(0, 5).join(', ')}${ps.length > 5 ? ` and ${ps.length - 5} more` : ''}`, size: 8, gap: 1 });
    if (f.line) b.push({ text: `Seen: ${f.line.split('\n').slice(0, 3).join(' | ')}`, size: 8, gap: 1 });
    b.push({ text: `Why: ${f.why} ${f.why_url}`, size: 8, gap: 1 });
    b.push({ text: `Fix: ${f.fix}${f.suggestion ? ' (suggestion from your own words: check it)' : ''}`, size: 8, gap: 5 });
  });
  b.push({ text: 'Checks', size: 11, bold: true, gap: 2 });
  for (const c of g.checks) b.push({ text: `${c.passed ? 'Passed' : c.passed === null ? 'Not judged' : 'Failed'}: ${c.label} (${c.detail})`, size: 8, gap: 1 });
  b.push({ text: `AI crawlers: ${g.crawlers.map((c) => `${c.name} ${c.robots}${/^refused/.test(c.firewall) ? `, firewall ${c.firewall}` : ''}`).join('; ')}.`, size: 8, gap: 2 });
  b.push({ text: LLMS_NOTE, size: 8, gap: 6 });
  return b;
}

/** What the free scan shows: the count, the top three, and the checks (passed and failed). */
export const geoFree = (g) => (g && g.findings ? { version: g.version, domain: g.domain, checked_at: g.checked_at, pages: g.pages.length, passed: g.passed, failed: g.failed, count: g.findings.length, top: g.findings.slice(0, 3).map((f) => ({ effect_word: f.effect_word, title: f.title, page: pagesOf(f)[0] || '', why_url: f.why_url })), checks: g.checks.map((c) => ({ label: c.label, passed: c.passed })) } : null);
