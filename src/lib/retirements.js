// Row 5992 (2026-12-20): AI model retirements (data/retirements.json) as registry entries, so the one detection engine
// (scan page, CLI, GitHub Action, MCP, VS Code), the Sunset Calendar, its iCal and RSS feeds and Sunset Watch all see them.
// An entry is marked `retirement`; it has no hosts or endpoints and is found by its model ids (`tokens`).
// Every sentence here is built from the vendor's own table row: the ids, the date, the listed replacement.
// Pure functions.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const code = (s) => `\`${s}\``;
const orList = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);

// The replacement the notice names, as a model id when it gives one, else its words.
export const replacementOf = (it) => (it.replacement && it.replacement.length ? orList(it.replacement.map(code)) : (it.replacementText || null));

// The request before and after, in the form this vendor's API takes the model id.
export function callExample(it) {
  const old = it.ids[0];
  const neu = it.replacement && it.replacement[0];
  if (!neu) return null;
  if (it.call === 'path') return { before: `POST .../publishers/google/models/${old}:generateContent`, after: `POST .../publishers/google/models/${neu}:generateContent` };
  return { before: `{ "model": "${old}", ... }`, after: `{ "model": "${neu}", ... }` };
}

// How many sourced facts a page about this retirement carries: date, notice, read date, affected ids, replacement,
// notice date, the call before and after. Fewer than 5 = the page is built but kept out of search (noindex).
export function factCount(it) {
  return 4 + (replacementOf(it) ? 1 : 0) + (it.noticeDate ? 1 : 0) + (callExample(it) ? 1 : 0);
}
export const indexable = (it) => factCount(it) >= 5;

export function toEntry(it) {
  const rep = replacementOf(it);
  const word = it.status === 'ended' ? 'was retired on' : 'retires on';
  const others = it.ids.slice(1);
  const summary = `${it.vendorName} lists ${code(it.ids[0])}${others.length ? ` (also ${others.map(code).join(', ')})` : ''} on its deprecations page: it ${word} ${longDate(it.date)}.${rep ? ` The replacement it names is ${rep}.` : ''}`;
  const entry = {
    id: it.id,
    name: `${it.vendorName} ${it.ids[0]}`,
    status: it.status,
    date: it.date,
    summary,
    source: { ...it.source },
    hosts: [],
    requirePath: false,
    endpoints: [],
    tokens: [...it.ids],
    breaks: [`After ${longDate(it.date)}, requests that name ${orList(it.ids.map(code))} are no longer served by ${it.vendorName}.`],
    steps: [
      `Search your code, config and environment variables for ${orList(it.ids.map(code))}.`,
      rep ? `Change the model id to ${rep}, the replacement ${it.vendorName} names.` : `Pick a current model from ${it.vendorName}'s model list; the notice names no replacement.`,
      'Run your tests and compare answers before the date: a newer model can answer differently.',
    ],
    quote: it.quote,
    retirement: { vendor: it.vendor, vendorName: it.vendorName, kind: it.kind, ids: [...it.ids], replacement: [...(it.replacement || [])], replacementText: it.replacementText || null, noticeDate: it.noticeDate || null, call: it.call, indexable: indexable(it) },
  };
  if (it.replacement && it.replacement.length) entry.successor = { name: it.replacement[0], url: it.source.url, note: `Named in ${it.vendorName}'s notice as the replacement.` };
  return entry;
}

// The registry with retirement entries added. which: 'scheduled' (the Worker: Watch, server scans, MCP) or 'all'
// (the browser copy the scan page, CLI, Action and VS Code read; past retirements are found too).
export function withRetirements(registry, data, which = 'all') {
  const known = new Set(registry.apis.map((a) => a.id));
  const items = (data && data.items || []).filter((it) => (which === 'all' || it.status === 'scheduled') && !known.has(it.id));
  return { ...registry, apis: [...registry.apis, ...items.map(toEntry)] };
}
