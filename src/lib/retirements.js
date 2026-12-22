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

// Row 6228: Anthropic's family aliases. Its notice lists versions (claude-1.0 ... claude-1.3, claude-instant-1.0 ...
// claude-instant-1.2, claude-2.0, claude-2.1); code often names the family (claude-1, claude-instant-1, claude-1-100k,
// claude-2), which was served by those same versions. When every listed version of a family has ended, the family
// name (and, for Claude 1, its -100k form) is matched too, on the entry of its newest version. A family with any version still served
// gets no alias. -> Map(item id -> [alias, ...])
export function familyAliases(items) {
  const fam = new Map();
  for (const it of items || []) {
    if (it.vendor !== 'anthropic') continue;
    for (const id of it.ids || []) {
      const m = /^(claude-(?:instant-)?\d+)\.\d+$/.exec(id);
      if (!m) continue;
      if (!fam.has(m[1])) fam.set(m[1], []);
      fam.get(m[1]).push(it);
    }
  }
  const out = new Map();
  const taken = new Set((items || []).flatMap((it) => it.ids || []));
  for (const [name, list] of fam) {
    if (!list.every((it) => it.status === 'ended')) continue;
    // Newest by date, then by version (claude-1.3 over claude-1.0 on the same date).
    const ver = (it) => Number((/\.(\d+)$/.exec(it.ids[0]) || [])[1] || 0);
    const newest = [...list].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : ver(b) - ver(a)))[0];
    // The 100k-context names existed for Claude 1 only (claude-1-100k, claude-instant-1-100k).
    const add = [name, ...(/-1$/.test(name) ? [`${name}-100k`] : [])].filter((a) => !taken.has(a));
    if (add.length) out.set(newest.id, [...(out.get(newest.id) || []), ...add]);
  }
  return out;
}

export function toEntry(it, aliases = []) {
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
    tokens: [...it.ids, ...aliases],
    breaks: [`After ${longDate(it.date)}, requests that name ${orList(it.ids.map(code))} are no longer served by ${it.vendorName}.`],
    steps: [
      `Search your code, config and environment variables for ${orList(it.ids.map(code))}.`,
      rep ? `Change the model id to ${rep}, the replacement ${it.vendorName} names.` : `Pick a current model from ${it.vendorName}'s model list; the notice names no replacement.`,
      'Run your tests and compare answers before the date: a newer model can answer differently.',
    ],
    quote: it.quote,
    ...(aliases.length ? { familyAliases: [...aliases] } : {}),
    retirement: { vendor: it.vendor, vendorName: it.vendorName, kind: it.kind, ids: [...it.ids], replacement: [...(it.replacement || [])], replacementText: it.replacementText || null, noticeDate: it.noticeDate || null, call: it.call, indexable: indexable(it) },
  };
  if (it.replacement && it.replacement.length) entry.successor = { name: it.replacement[0], url: it.source.url, note: `Named in ${it.vendorName}'s notice as the replacement.` };
  return entry;
}

// The registry with retirement entries added. which: 'scheduled' (the Worker: Watch, server scans, MCP) or 'all'
// (the browser copy the scan page, CLI, Action and VS Code read; past retirements are found too).
export function withRetirements(registry, data, which = 'all') {
  const known = new Set(registry.apis.map((a) => a.id));
  const all = data && data.items || [];
  const aliases = familyAliases(all);
  const items = all.filter((it) => (which === 'all' || it.status === 'scheduled') && !known.has(it.id));
  return { ...registry, apis: [...registry.apis, ...items.map((it) => toEntry(it, aliases.get(it.id) || []))] };
}
