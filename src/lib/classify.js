// Result words for one source check. `classifyStatus` is the function from scriptsold's link checker
// (scripts/check-links.mjs), copied as it is and tested again here. `classifyCheck` adds what the monthly
// re-check knows on top: the text hash and the quote.
export function normalisePath(u) {
  return new URL(u).pathname.replace(/\/+$/, '').toLowerCase();
}
// ok | redirected | blocked | dead | unreachable
export function classifyStatus(status, requestedUrl, finalUrl) {
  if (status >= 200 && status < 300) {
    if (finalUrl && normalisePath(finalUrl) !== normalisePath(requestedUrl)) return 'redirected';
    return 'ok';
  }
  if (status === 401 || status === 403 || status === 429 || status === 999) return 'blocked';
  if (status === 404 || status === 410) return 'dead';
  return 'unreachable';
}
// unchanged | changed | moved | unreachable | blocked | dead
// previousHash is the hash of the last check that read a page (null when there is none). A first check has nothing
// to differ from, so it is "unchanged" unless the quote is missing. quoteFound is null when the entry has no quote.
export function classifyCheck({ status, requestedUrl, finalUrl, hash, previousHash, quoteFound }) {
  const base = classifyStatus(status, requestedUrl, finalUrl);
  if (base === 'dead' || base === 'blocked' || base === 'unreachable') return base;
  if (base === 'redirected') return 'moved';
  if (previousHash && hash && previousHash !== hash) return 'changed';
  if (quoteFound === false) return 'changed';
  return 'unchanged';
}
