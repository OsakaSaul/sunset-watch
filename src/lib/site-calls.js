// Row 7124: the dead and dying APIs a website's own scripts call. Read only, from the page and the same-origin scripts the
// website scan has already fetched (src/api/site-scan.js); no request of its own. Only a full address of a known endpoint
// counts: a name in the text, a link or a library name is no call. The query of the address (which can hold a key) is
// never kept.
//
// siteCalls(sources, registry, pageUrl) -> [{ id, name, status, date, seen, script, line, host, notice, instead, instead_url }]
//   script: the script's address without its query, '' for the page itself; line: 0 when it says nothing (row 7189)
//
// It runs inside a request with about 10 ms of computing time, next to the other checks, so it is one pass: it jumps from
// "//" to "//", looks the host up in a map, and does the rest (path, comment, line number) only for a host we know.
const MAX_CALLS = 10;
const TAGS = new Set(['ua-measurement-protocol']);   // a tag the page loads: src/lib/site-extra.js already reports it, with its own fix
const live = (a) => !TAGS.has(a.id) && (a.status === 'ended' || a.status === 'scheduled') && !a.retirement && (a.hosts || []).length && (a.endpoints || []).length;
const ADDRESS = /([a-z0-9.-]{4,253})(\/[^\s'"`)<>\\?#]*)?/iy;

const byHost = new WeakMap();   // registry -> Map(host -> [api]), once per registry
function hostsOf(registry) {
  if (!byHost.has(registry)) {
    const m = new Map();
    for (const a of registry.apis || []) if (live(a)) for (const h of a.hosts) m.set(h, [...(m.get(h) || []), a]);
    byHost.set(registry, m);
  }
  return byHost.get(registry);
}
// "eu.api.old.com" -> the APIs of "eu.api.old.com", "api.old.com" and "old.com"
function apisFor(hosts, host) {
  const out = [];
  for (let h = host.toLowerCase(); h.includes('.'); h = h.slice(h.indexOf('.') + 1)) if (hosts.has(h)) out.push(...hosts.get(h));
  return out;
}
// The page itself is read for its inline scripts only: an address in its text, its links or its data blocks is not a call.
function inScript(html, at) {
  const open = html.lastIndexOf('<script', at);
  if (open === -1 || html.lastIndexOf('</script', at) > open) return false;
  const end = html.indexOf('>', open);
  return end !== -1 && end < at && !/\btype\s*=\s*["']?(application\/(ld\+)?json|text\/(template|x-))/i.test(html.slice(open, end));
}

export function siteCalls(sources = [], registry = { apis: [] }, pageUrl = '') {
  const hosts = hostsOf(registry);
  const out = new Map();
  for (const s of sources) {
    if (s.kind !== 'text' || /\.css(\?|$)/i.test(s.url)) continue;
    const { text } = s;
    const page = s.url === pageUrl;
    for (let at = text.indexOf('//'); at !== -1 && out.size < MAX_CALLS; at = text.indexOf('//', at + 2)) {
      ADDRESS.lastIndex = at + 2;
      const m = ADDRESS.exec(text);
      if (!m || !m[2]) continue;
      const apis = apisFor(hosts, m[1]).filter((a) => !out.has(a.id) && a.endpoints.some((ep) => new RegExp(ep.pathPattern).test(m[2])));
      if (!apis.length || (page && !inScript(text, at))) continue;
      const start = text.lastIndexOf('\n', at) + 1;
      if (/^\s*(\/\/|\*|\/\*)/.test(text.slice(start, start + 200))) continue;   // a comment
      const line = text.slice(0, at).split('\n').length;
      const file = page ? 'the page itself' : new URL(s.url).pathname.split('/').pop();
      const long = line > 5 || text.indexOf('\n', at) !== -1;   // a minified file is one long line: its number says nothing
      for (const a of apis) out.set(a.id, { id: a.id, name: a.name, status: a.status, date: a.date || null, seen: `https://${m[1]}${m[2].slice(0, 100)} in ${file}${long ? `, line ${line}` : ''}`, script: page ? '' : s.url.split(/[?#]/)[0], line: long ? line : 0, host: m[1], notice: a.source?.url || '', instead: a.successor?.name || '', instead_url: a.successor?.url || a.replacement_url || '' });
    }
  }
  return [...out.values()];
}
