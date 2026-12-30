// Row 7308: finds page.link addresses, reads Google's export file, and makes the table of links to replace. Pure (tested).

// "page.link" is also a variable of site generators ({{ page.link }}, site.page.link): an address has something before it that says so.
const LINK = /((?:https?:)?\/\/|(?<=applinks:|["'`>]))([a-z0-9][a-z0-9-]*\.page\.link)(?![\w.-])((?:[/?][^\s"'`<>\\|]*)?)/gi;
const SHORT = /^\/([A-Za-z0-9_-]{1,64})\/?(?:\?.*)?$/;

// What stands after the host. -> { kind, id, to, rest }   kind: short, long (the target is in it), made (built from parts), host
function kindOf(host, raw) {
  let rest = raw.replace(/[.,;:!*]+$/, '');
  if (!/[([{]/.test(rest)) rest = rest.replace(/[)\]}]+[.,;:!*)\]}]*$/, '');
  const path = rest.replace(/&amp;/g, '&');
  const base = `https://${host.toLowerCase()}`;
  if (/[${]|%[sd@]|[?&]link=$|^\/?\?/.test(path) && !/[?&]link=https?(:|%3a)/i.test(path)) return { kind: 'made', id: base, to: null, rest };
  if (/[?&]link=/.test(path)) {
    let to = null;
    try { to = new URL(`${base}${path[0] === '?' ? '/' : ''}${path}`).searchParams.get('link'); } catch { to = null; }
    if (/[${]|%[sd@](?![0-9a-f])/i.test(path)) return { kind: 'made', id: base, to: null, rest };
    return { kind: 'long', id: `${base}${path}`, to: /^https?:\/\/[^/]/i.test(to || '') ? to : null, rest };
  }
  const s = SHORT.exec(path);
  if (s) return { kind: 'short', id: `${base}/${s[1]}`, to: null, rest };
  if (path === '' || path === '/') return { kind: 'host', id: base, to: null, rest: '' };
  return { kind: 'short', id: `${base}${path.split(/[?#]/)[0]}`, to: null, rest };
}

/** Every page.link address in a text. -> [{ at, hostAt, end, host, kind, id, to }]   at: where the address starts, with https:// */
export function linksIn(text) {
  const out = [];
  if (!/\.page\.link/i.test(text)) return out;
  for (const m of text.matchAll(LINK)) {
    const hostAt = m.index + m[1].length;
    const { rest, ...k } = kindOf(m[2], m[3] || '');
    out.push({ at: m.index, hostAt, end: hostAt + m[2].length + rest.length, host: m[2].toLowerCase(), ...k });
  }
  return out;
}

// A CSV file, quotes respected.
export function csvRows(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const close = () => { row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') close();
    else if (c !== '\r') cell += c;
  }
  close();
  return rows;
}

const WEB = /^https?:\/\/[^\s/]+\S*$/i;
/** Google's export (one CSV file for each link domain): [{ id, to, name }], or null when it is another table. */
export function readExport(text) {
  const rows = csvRows(String(text).replace(/^\uFEFF/, ''));
  if (rows.length < 2) return null;
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/_/g, ' '));
  const col = (...res) => { for (const re of res) { const i = head.findIndex((h) => re.test(h)); if (i !== -1) return i; } return -1; };
  const short = col(/^short ?(dynamic ?)?(link|url)/, /short/);
  const deep = col(/^deep ?link/, /^link$/, /\(link\)/);
  if (short === -1 || deep === -1 || short === deep) return null;
  const name = col(/^link name/);
  const out = [];
  for (const r of rows.slice(1)) {
    const a = (r[short] || '').trim();
    const id = WEB.test(a) ? a : /^[\w-]+(\.[\w-]+)+\/\S/.test(a) ? `https://${a}` : null;
    const to = (r[deep] || '').trim();
    if (id) out.push({ id: id.replace(/^http:/i, 'https:'), to: WEB.test(to) ? to : null, name: name === -1 ? '' : (r[name] || '').trim() });
  }
  return out.length ? out : null;
}
export const isExport = (f) => /\.csv$/i.test(f.path) && Boolean(readExport(f.text));

/** An address as it may stand between quotes, in a table cell or in a config file. */
export const safeAddress = (u) => u.replace(/["'`<>\\\s|]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

/** Where every old link goes. known: Map(id -> { to, state }) from our look-up; the export file and the link itself win over it. */
export function targetsOf(files, known = new Map()) {
  const out = new Map(known);
  for (const f of files) if (isExport(f)) for (const e of readExport(f.text)) if (e.to) out.set(e.id, { to: e.to, state: 'known', name: e.name });
  return out;
}

/** The table: every old link once, with the places where it stands. */
export function linkTable(files, targets = new Map()) {
  const rows = new Map();
  const put = (id) => { if (!rows.has(id)) { const t = targets.get(id) || {}; rows.set(id, { old: id, places: [], to: t.to || null, state: t.state || 'unknown' }); } return rows.get(id); };
  for (const f of files) {
    if (isExport(f)) { for (const e of readExport(f.text)) put(e.id); continue; }
    const starts = [0];
    const all = linksIn(f.text).filter((x) => x.kind === 'short' || x.kind === 'long');
    if (!all.length) continue;
    for (let i = f.text.indexOf('\n'); i !== -1; i = f.text.indexOf('\n', i + 1)) starts.push(i + 1);
    let row = 0;
    for (const x of all) {
      while (row + 1 < starts.length && starts[row + 1] <= x.at) row += 1;
      const r = put(x.id);
      r.places.push(`${f.path}, line ${row + 1}`);
      if (x.to) { r.to = x.to; r.state = 'known'; }
    }
  }
  return [...rows.values()];
}

/** For a spreadsheet: tab separated, one link a line. */
export const tableText = (rows) => ['Old link\tNew address\tWhere it stands', ...rows.map((r) => [r.old, r.to ? safeAddress(r.to) : '', r.places.join('; ')].join('\t'))].join('\n');

/** Links on a domain of your own can go on: one redirect for each, for firebase.json. */
export function redirectsFor(rows) {
  const list = [];
  for (const r of rows) { const u = new URL(r.old); if (r.to && !/\.page\.link$/i.test(u.hostname)) list.push({ source: u.pathname, destination: safeAddress(r.to), type: 302 }); }
  return list.length ? JSON.stringify({ hosting: { redirects: list } }, null, 2) : '';
}
