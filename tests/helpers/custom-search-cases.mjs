// Row 7292: the same searches and answers for every language of recipes/custom-search. The answers have the field names of
// the services' own interface descriptions (read on 2026-12-29); names and addresses are made up.
export const ANSWERS = {
  agent: { results: [{ id: '1', document: { id: '1', derivedStructData: { title: 'Refund policy', link: 'https://www.example.com/refunds', snippets: [{ snippet: 'Our <b>refund</b> policy &amp; terms', snippet_status: 'SUCCESS' }] } } }, { id: '2', document: { id: '2', derivedStructData: { title: 'Shipping', link: 'https://docs.example.com/shipping' } } }], totalSize: 76, nextPageToken: 'abc' },
  brave: { type: 'search', query: { original: 'x', more_results_available: true }, web: { type: 'search', results: [{ title: 'Refund policy', url: 'https://www.example.com/refunds', description: 'Our <strong>refund</strong> policy &amp; terms' }, { title: 'Shipping', url: 'https://docs.example.com/shipping', description: '' }] } },
  serpapi: { search_information: { total_results: 1340000 }, organic_results: [{ position: 1, title: 'Refund policy', link: 'https://www.example.com/refunds', snippet: 'Our refund policy & terms' }, { position: 2, title: 'Shipping', link: 'https://docs.example.com/shipping' }], serpapi_pagination: { next: 'https://serpapi.com/search.json?start=10' } },
  searxng: { query: 'x', number_of_results: 0, results: [{ title: 'Refund policy', url: 'https://www.example.com/refunds', content: 'Our refund policy & terms' }, { title: 'Shipping', url: 'https://docs.example.com/shipping', content: '' }] },
};
export const EMPTY = { agent: { totalSize: 0 }, brave: { query: { more_results_available: false } }, serpapi: { search_information: {} }, searxng: { results: [] } };
export const PARAMS = [
  { q: 'refund policy' },
  { q: 'refund policy', num: '5', start: '11', cx: 'abc:123', key: 'old' },
  { q: 'käse & brot', siteSearch: 'example.com', gl: 'de', lr: 'lang_de', safe: 'active', dateRestrict: 'w1' },
  { q: 'plans', exactTerms: 'free plan', excludeTerms: 'beta', fileType: 'pdf', siteSearch: 'old.example.com', siteSearchFilter: 'e', dateRestrict: 'm1', safe: 'off' },
];
export const ENV = { SEARCH_API_KEY: 'k+1/2', SEARCH_PROJECT_ID: 'proj', SEARCH_APP_ID: 'app', SEARCH_BASE_URL: 'https://search.example.org/' };
export const WAYS = ['agent', 'brave', 'serpapi', 'searxng'];
// A request written so that languages which encode an address differently ("+" or "%20") still compare equal.
export const sameRequest = (r) => {
  const u = new URL(r.url);
  const headers = Object.fromEntries((Array.isArray(r.headers) ? r.headers.map((h) => h.split(/:\s*/, 2)) : Object.entries(r.headers)).map(([k, v]) => [k.toLowerCase(), v]));
  return { address: u.origin + u.pathname, query: Object.fromEntries([...u.searchParams].sort()), headers, body: r.body ? JSON.parse(r.body) : null };
};
