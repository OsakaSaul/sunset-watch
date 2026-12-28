// Stand-in for Google's Custom Search JSON API, which ends on January 1, 2027. Made with scriptsold.com/google-custom-search
// It takes the call you already make, asks the search service you chose, and answers in the old shape (items, title,
// link, snippet, searchInformation, queries), so the rest of your code stays as it is. Any other address passes through.
//
// Settings (environment variables):
//   SEARCH_PROVIDER    agent (Google Agent Search, your own sites) | brave | serpapi | searxng   (now: __WAY__)
//   SEARCH_API_KEY     the key of that service (searxng needs none)
//   SEARCH_PROJECT_ID  agent only: the Google Cloud project
//   SEARCH_APP_ID      agent only: the id of the search app
//   SEARCH_BASE_URL    searxng only: the address of your own instance
//   SEARCH_SITES       optional, not for agent: only these sites, for example "example.com,docs.example.com"
// Not covered, and said out loud: image search (searchType=image). Fields only Google sent, such as pagemap, are missing.

const env = (name) => (typeof process !== 'undefined' && process.env && process.env[name]) || '';
const isOldCall = (u) => /^https?:\/\/(www|content|customsearch|content-customsearch)\.googleapis\.com\/customsearch\/v1(\/siterestrict)?\/?(\?|$)/i.test(u);
const plain = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/gi, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const whole = (v, fallback) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : fallback; };
const fail = (status, message) => ({ status, body: { error: { code: status, message, errors: [{ message, domain: 'search', reason: 'searchFailed' }], status: 'SEARCH_FAILED' } } });

// The old options that belong in the words of the search.
function words(p, provider) {
  let q = String(p.q || '');
  if (p.exactTerms) q += ` "${p.exactTerms}"`;
  if (p.excludeTerms) q += ` -${p.excludeTerms}`;
  if (p.orTerms) q += ` (${String(p.orTerms).trim().split(/\s+/).join(' OR ')})`;
  if (provider === 'agent') return q.trim();
  if (p.fileType) q += ` filetype:${p.fileType}`;
  if (p.siteSearch) q += ` ${p.siteSearchFilter === 'e' ? '-' : ''}site:${p.siteSearch}`;
  const sites = env('SEARCH_SITES').split(',').map((s) => s.trim()).filter(Boolean);
  if (sites.length && !(p.siteSearch && p.siteSearchFilter !== 'e')) q += sites.length === 1 ? ` site:${sites[0]}` : ` (${sites.map((s) => `site:${s}`).join(' OR ')})`;
  return q.trim();
}

// "d5", "w2", "m1", "y1" -> [unit, number]
const age = (p) => { const m = /^([dwmy])(\d*)$/.exec(String(p.dateRestrict || '')); return m ? [m[1], Number(m[2] || 1)] : null; };
const lang = (p) => { const m = /^lang_([a-z]{2})/i.exec(String(p.lr || '')); return m ? m[1].toLowerCase() : ''; };

function requestFor(provider, p, num, start) {
  const key = env('SEARCH_API_KEY');
  const q = words(p, provider);
  const a = age(p);
  if (provider === 'agent') {
    const config = `projects/${env('SEARCH_PROJECT_ID')}/locations/global/collections/default_collection/engines/${env('SEARCH_APP_ID')}/servingConfigs/default_search`;
    const filter = [];
    if (p.siteSearch && p.siteSearchFilter !== 'e') filter.push(`siteSearch:"${/^https?:/.test(p.siteSearch) ? p.siteSearch : `https://${p.siteSearch}`}"`);
    if (p.fileType) filter.push(`fileType:".${String(p.fileType).replace(/^\./, '')}"`);
    if (p.lr) filter.push(`lr:"${p.lr}"`);
    if (p.cr) filter.push(`cr:"${p.cr}"`);
    const body = { servingConfig: config, query: q, pageSize: num, offset: start - 1, contentSearchSpec: { snippetSpec: { returnSnippet: true } } };
    if (filter.length) body.filter = filter.join(' AND ');
    if (p.safe === 'active') body.safeSearch = true;
    return { url: `https://discoveryengine.googleapis.com/v1/${config}:searchLite?key=${encodeURIComponent(key)}`, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  }
  const s = new URLSearchParams();
  if (provider === 'brave') {
    s.set('q', q);
    s.set('count', String(num));
    s.set('offset', String(Math.min(9, Math.floor((start - 1) / num))));
    s.set('result_filter', 'web');
    s.set('text_decorations', 'false');
    if (p.gl) s.set('country', String(p.gl).toUpperCase());
    if (lang(p)) s.set('search_lang', lang(p));
    if (p.safe) s.set('safesearch', p.safe === 'active' ? 'strict' : 'off');
    if (a) {
      const days = a[1] * { d: 1, w: 7, m: 31, y: 365 }[a[0]];
      const day = (ms) => new Date(ms).toISOString().slice(0, 10);
      s.set('freshness', { 1: 'pd', 7: 'pw', 31: 'pm', 365: 'py' }[days] || `${day(Date.now() - days * 864e5)}to${day(Date.now())}`);
    }
    return { url: `https://api.search.brave.com/res/v1/web/search?${s}`, method: 'GET', headers: { accept: 'application/json', 'x-subscription-token': key } };
  }
  if (provider === 'serpapi') {
    s.set('engine', 'google');
    s.set('q', q);
    if (start > 1) s.set('start', String(start - 1));
    for (const k of ['gl', 'hl', 'lr', 'cr', 'safe']) if (p[k]) s.set(k, p[k]);
    if (a) s.set('tbs', `qdr:${a[0]}${a[1]}`);
    s.set('api_key', key);
    return { url: `https://serpapi.com/search.json?${s}`, method: 'GET', headers: { accept: 'application/json' } };
  }
  s.set('q', q);
  s.set('format', 'json');
  s.set('pageno', String(Math.floor((start - 1) / 10) + 1));
  if (lang(p)) s.set('language', lang(p));
  if (p.safe) s.set('safesearch', p.safe === 'active' ? '2' : '0');
  if (a) s.set('time_range', { d: 'day', w: 'week', m: 'month', y: 'year' }[a[0]]);
  return { url: `${env('SEARCH_BASE_URL').replace(/\/+$/, '')}/search?${s}`, method: 'GET', headers: { accept: 'application/json' } };
}

// The new answer in the old shape.
function oldShape(provider, data, p, num, start) {
  let rows = [];
  let total = null;
  let more = false;
  if (provider === 'agent') {
    rows = (data.results || []).map((r) => (r.document && r.document.derivedStructData) || {}).map((d) => ({ title: d.title, link: d.link, snippet: d.snippets && d.snippets[0] && d.snippets[0].snippet }));
    total = Number(data.totalSize || 0);
    more = Boolean(data.nextPageToken);
  } else if (provider === 'brave') {
    rows = ((data.web && data.web.results) || []).map((r) => ({ title: r.title, link: r.url, snippet: r.description }));
    more = Boolean(data.query && data.query.more_results_available);
  } else if (provider === 'serpapi') {
    rows = (data.organic_results || []).map((r) => ({ title: r.title, link: r.link, snippet: r.snippet }));
    total = Number((data.search_information && data.search_information.total_results) || 0);
    more = Boolean(data.serpapi_pagination && data.serpapi_pagination.next);
  } else {
    rows = (data.results || []).map((r) => ({ title: r.title, link: r.url, snippet: r.content }));
    more = rows.length > 0;
  }
  rows = rows.filter((r) => r.link).slice(0, num);
  if (total === null) total = start - 1 + rows.length + (more ? 1 : 0);   // this service does not count all matches
  const items = rows.map((r) => {
    let displayLink = '';
    try { displayLink = new URL(r.link).hostname; } catch { displayLink = ''; }
    return { kind: 'customsearch#result', title: plain(r.title), htmlTitle: String(r.title || ''), link: r.link, displayLink, snippet: plain(r.snippet), htmlSnippet: String(r.snippet || ''), formattedUrl: r.link };
  });
  const page = (startIndex) => ({ totalResults: String(total), searchTerms: String(p.q || ''), count: items.length, startIndex, inputEncoding: 'utf8', outputEncoding: 'utf8', safe: p.safe || 'off', cx: p.cx || '' });
  const out = { kind: 'customsearch#search', queries: { request: [page(start)] }, searchInformation: { searchTime: 0, formattedSearchTime: '0', totalResults: String(total), formattedTotalResults: total.toLocaleString('en-US') } };
  if (more && items.length) out.queries.nextPage = [{ ...page(start + num), count: num }];
  if (items.length) out.items = items;   // Google left "items" out when nothing was found
  return out;
}

/** Runs one search with the old parameters (q, num, start, siteSearch, ...). -> { status, body } */
export async function customSearch(params) {
  const p = params || {};
  const provider = (env('SEARCH_PROVIDER') || '__WAY__').toLowerCase();
  if (!['agent', 'brave', 'serpapi', 'searxng'].includes(provider)) return fail(500, `SEARCH_PROVIDER is "${provider}". Use agent, brave, serpapi or searxng.`);
  const missing = { agent: ['SEARCH_API_KEY', 'SEARCH_PROJECT_ID', 'SEARCH_APP_ID'], brave: ['SEARCH_API_KEY'], serpapi: ['SEARCH_API_KEY'], searxng: ['SEARCH_BASE_URL'] }[provider].filter((k) => !env(k));
  if (missing.length) return fail(500, `Set ${missing.join(', ')} for the search service "${provider}".`);
  if (p.searchType) return fail(400, 'Image search (searchType) is not covered by this stand-in.');
  if (!p.q) return fail(400, 'Request contains an invalid argument: q is missing.');
  const num = Math.min(10, whole(p.num, 10));
  const start = whole(p.start, 1);
  const r = requestFor(provider, p, num, start);
  let res;
  try { res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body }); } catch { return fail(503, `The search service "${provider}" could not be reached.`); }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok || !data) return fail(res.ok ? 502 : res.status, `The search service "${provider}" answered ${res.status}.`);
  return { status: 200, body: oldShape(provider, data, p, num, start) };
}

const pairs = (x) => (x instanceof URLSearchParams ? Object.fromEntries(x) : Object.fromEntries(Object.entries(x || {}).filter(([, v]) => v !== undefined && v !== null)));
const addressOf = (input) => String(input && typeof input === 'object' && 'url' in input ? input.url : input);
const paramsOf = (address, extra) => ({ ...Object.fromEntries(new URL(address).searchParams), ...pairs(extra) });

/** In place of fetch(url, init). */
export async function customSearchFetch(input, init) {
  const address = addressOf(input);
  if (!isOldCall(address)) return fetch(input, init);
  const { status, body } = await customSearch(paramsOf(address));
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}

/** Around axios, axios.get or an axios instance: customSearchAxios(axios.get)(url, config). */
export function customSearchAxios(original) {
  return async (first, second) => {
    const config = first && typeof first === 'object' && !(first instanceof URL) ? first : second || {};
    const address = config === first ? String(first.url || '') : String(first);
    if (!isOldCall(address)) return second === undefined ? original(first) : original(first, second);
    const { status, body } = await customSearch(paramsOf(address, config.params));
    const response = { data: body, status, statusText: status === 200 ? 'OK' : 'Error', headers: { 'content-type': 'application/json' }, config };
    if (status === 200) return response;
    throw Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, code: 'ERR_BAD_RESPONSE', response, config });
  };
}

/** In place of google.customsearch('v1') and customsearch({ version: 'v1' }): .cse.list(params). */
export function customSearchService() {
  const list = async (params) => {
    const { status, body } = await customSearch(params);
    if (status === 200) return { data: body, status, statusText: 'OK', headers: {}, config: {} };
    throw Object.assign(new Error(body.error.message), { code: status, response: { data: body, status } });
  };
  return { cse: { list, siterestrict: { list } } };
}
