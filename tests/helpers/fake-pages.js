// A fake fetch for the source pages the monthly re-check reads. pages maps a URL to one of:
//   { status, body, headers }                a normal answer
//   { status: 301, location: '<url>' }       a redirect (the caller uses redirect: 'manual')
//   'network' or 'timeout'                   an error
//   a function (url, init) => any of the above
// Unknown URLs answer 404. Every call is recorded with its headers, so tests can check the User-Agent.
export function createFakePages(pages = {}) {
  const calls = [];
  async function fetch(url, init = {}) {
    // The Workers runtime refuses this value (only 'follow' and 'manual' exist there); Node accepts it. Fail like Workers.
    if (init.redirect === 'error') throw new TypeError('Invalid redirect value, must be one of "follow" or "manual"');
    const key = String(url);
    calls.push({ url: key, init, headers: Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v])) });
    let a = pages[key];
    if (typeof a === 'function') a = a(key, init);
    if (a === undefined) a = { status: 404, body: 'not found' };
    if (a === 'network') throw new TypeError('fetch failed');
    if (a === 'timeout') { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; }
    const headers = { 'content-type': 'text/html; charset=utf-8', ...(a.headers || {}) };
    if (a.location) headers.location = a.location;
    return new Response(a.body ?? '', { status: a.status ?? 200, headers });
  }
  // pageCalls / pageCount leave out robots.txt reads (row 5970: the re-check reads each site's robots.txt first).
  const pageCalls = () => calls.filter((c) => !c.url.endsWith('/robots.txt'));
  return { fetch, calls, get count() { return calls.length; }, get pageCalls() { return pageCalls(); }, get pageCount() { return pageCalls().length; }, set: (url, v) => { pages[url] = v; } };
}
