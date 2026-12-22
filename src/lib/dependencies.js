// Row 6256: "Everything you depend on". One list per project that joins, with no second store:
//   - what the project's own check found (packages, runtimes, outside APIs, AI models; on a website project the
//     libraries, server software and the outside tools its pages load),
//   - what the website check found on the account's site project linked to it (inputs_json.site_project),
//   - tools the user adds by hand or from a pasted list or CSV (inputs_json.tools), and owners (inputs_json.owners).
// Lines are deduplicated (Stripe in code and Stripe on the site are one line with two places). A date is shown only
// with its source: a notice, a registry or endoflife.date link, or "your entry" for a date the user typed.
// Pure functions only: the API (src/api/dependencies.js) reads the rows and calls these.
import { cleanVendorDomain } from './vendor-risk.js';
import { replacementsFor } from './exit-pack.js';
import { CATS, ALTERNATIVES } from './site-audit.js';

export const DEPENDENCIES_VERSION = '1.0.0';
export const MAX_TOOLS = 200;       // hand-added tools per project
export const SOON_DAYS = 182;       // "ends soon": an end date within about six months
const DAY = 86400000;

// Plain words for the categories a person adds by hand; the website ones come from the site check (CATS).
export const HAND_CATEGORIES = {
  tool: 'Paid tool or app',
  hosting: 'Hosting or servers',
  database: 'Database',
  email: 'Email',
  payments: 'Payments',
  analytics: 'Analytics',
  chat: 'Chat or support',
  domain: 'Domain name',
  other: 'Other',
};
const KIND_WHAT = { api: 'Outside API or service', model: 'AI model', runtime: 'Runtime or platform', package: 'Package in the code', library: 'Library on the website', vendor: 'Company you watch' };
export const HEALTH_WORDS = {
  ended: 'Past its end',
  scheduled: 'End date announced',
  vulnerable: 'Known vulnerability',
  deprecated: 'Deprecated by its maker',
  moved: 'Moved, no end date published',
  behind: 'Behind its latest major version',
  unknown: 'Not checked yet',
  ok: 'No warning found',
  hand: 'Added by you, not checked',
};
const ORDER = ['ended', 'scheduled', 'vulnerable', 'deprecated', 'moved', 'behind', 'unknown', 'hand', 'ok'];
const worse = (a, b) => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const httpUrl = (s) => { try { const u = new URL(String(s || '').trim()); return /^https?:$/.test(u.protocol) ? u.toString() : ''; } catch { return ''; } };
const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
export const daysBetween = (fromIso, toIso) => Math.round((Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)) / DAY);

// ---------- names that mean the same thing ----------
const STOP = /\b(api|apis|sdk|js|inc|ltd|llc|gmbh|the|app|io|com|client|node|python|official)\b/g;
export function normName(name) {
  let s = String(name || '').toLowerCase();
  if (s.startsWith('@') && s.includes('/')) s = s.split('/')[1];          // @stripe/stripe-js -> stripe-js
  s = s.replace(/\(.*?\)/g, ' ').replace(/^wordpress plugin\s+/, '').replace(STOP, ' ').replace(/[^a-z0-9]+/g, '');
  return s;
}
const domainLabel = (d) => (d ? d.split('.')[0] : '');

// ---------- the user's own entries ----------
/** Clean one hand-added tool. -> { tool } or { error } */
export function cleanTool(t, i = 0) {
  const name = clip(t?.name, 80);
  if (!name) return { error: `Line ${i + 1}: a tool needs a name.` };
  const site = clip(t?.website, 200);
  const domain = site ? cleanVendorDomain(site) : null;
  if (site && !domain) return { error: `Line ${i + 1} (${name}): "${site}" is not a website address.` };
  const out = { id: clip(t?.id, 40) || `t${Date.now().toString(36)}${i}`, name, ...(domain ? { website: domain } : {}) };
  const cat = clip(t?.category, 20).toLowerCase();
  out.category = HAND_CATEGORIES[cat] ? cat : guessCategory(cat);
  for (const k of ['renewal', 'end_date']) {
    const v = normDate(t?.[k]);
    if (v === null) return { error: `Line ${i + 1} (${name}): "${clip(t?.[k], 30)}" is not a date; write it as yyyy-mm-dd.` };
    if (v) out[k] = v;
  }
  if (t?.end_source) {
    const u = httpUrl(t.end_source);
    if (!u) return { error: `Line ${i + 1} (${name}): the source of the end date must be a web address.` };
    out.end_source = u;
  }
  if (t?.cost !== undefined && t?.cost !== null && String(t.cost).trim() !== '') {
    const n = Number(String(t.cost).replace(/[^0-9.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return { error: `Line ${i + 1} (${name}): the monthly cost must be a number.` };
    out.cost = Math.round(n * 100) / 100;
  }
  const owner = clip(t?.owner, 80);
  if (owner) out.owner = owner;
  return { tool: out };
}
function guessCategory(s) {
  if (!s) return 'tool';
  if (/host|server|cloud|cdn|vps/.test(s)) return 'hosting';
  if (/data ?base|db|sql|mongo|redis/.test(s)) return 'database';
  if (/mail/.test(s)) return 'email';
  if (/pay|billing/.test(s)) return 'payments';
  if (/analytic|track/.test(s)) return 'analytics';
  if (/chat|support|help ?desk/.test(s)) return 'chat';
  if (/domain|dns/.test(s)) return 'domain';
  return 'tool';
}
/** '' when empty, null when not a date, else yyyy-mm-dd. Takes yyyy-mm-dd, yyyy/mm/dd and yyyy-mm (first of the month). */
export function normDate(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) { const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`; return isIsoDate(d) ? d : null; }
  m = /^(\d{4})[-/.](\d{1,2})$/.exec(s);
  if (m) { const d = `${m[1]}-${m[2].padStart(2, '0')}-01`; return isIsoDate(d) ? d : null; }
  return null;
}

// A pasted list: one tool a line ("Name, website, renewal, monthly cost, owner"), or a CSV with a header row that
// names its columns (name/tool, website/url/domain, category/type, renewal/renews, cost/monthly, owner, end/end date).
const HEAD = {
  name: /^(name|tool|service|product|vendor|app)$/,
  website: /^(website|site|url|domain|web ?site|address)$/,
  category: /^(category|type|kind|what)$/,
  renewal: /^(renewal|renews|renewal ?date|next ?renewal|renew ?on)$/,
  cost: /^(cost|monthly|monthly ?cost|price|per ?month|cost ?per ?month|amount)$/,
  owner: /^(owner|who|contact|responsible)$/,
  end_date: /^(end|end ?date|ends|end ?of ?support|sunset)$/,
  end_source: /^(source|end ?source|notice|link)$/,
};
export function csvRows(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"' && cell === '') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x));
}
/** -> { tools: [clean tool], errors: [text] } */
export function parseToolList(text, { start = 0 } = {}) {
  const rows = csvRows(text).slice(0, MAX_TOOLS + 1);
  if (!rows.length) return { tools: [], errors: [] };
  let cols = ['name', 'website', 'renewal', 'cost', 'owner'];
  const head = rows[0].map((h) => h.toLowerCase().replace(/[_-]+/g, ' ').trim());
  const named = head.map((h) => Object.keys(HEAD).find((k) => HEAD[k].test(h)) || null);
  let body = rows;
  if (named.filter(Boolean).length >= 2 && named.includes('name')) { cols = named; body = rows.slice(1); }
  else if (rows[0].length >= 2 && !cleanVendorDomain(rows[0][1] || '') && !normDate(rows[0][1] || '')) {
    // "Name, renewal, cost" style without a website: place values by what they look like
    cols = null;
  }
  const tools = [], errors = [];
  body.forEach((r, i) => {
    let t;
    if (cols) { t = {}; cols.forEach((k, j) => { if (k && r[j] !== undefined && r[j] !== '') t[k] = r[j]; }); }
    else {
      t = { name: r[0] };
      for (const v of r.slice(1)) {
        if (!t.website && cleanVendorDomain(v) && /\./.test(v) && !/^\d/.test(v)) t.website = v;
        else if (!t.renewal && normDate(v)) t.renewal = v;
        else if (t.cost === undefined && /^[^A-Za-z]*\d[\d.,]*[^A-Za-z]*$/.test(v)) t.cost = v;
        else if (!t.owner) t.owner = v;
      }
    }
    t.id = `t${(start + i).toString(36)}${Math.abs(hash(`${t.name}|${t.website || ''}`)).toString(36)}`;
    const c = cleanTool(t, i + (body === rows ? 0 : 1));
    if (c.error) errors.push(c.error); else tools.push(c.tool);
  });
  if (rows.length > MAX_TOOLS + (body === rows ? 0 : 1)) errors.push(`Only the first ${MAX_TOOLS} lines were read.`);
  return { tools, errors };
}
function hash(s) { let h = 0; for (const c of s) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; return h; }

// ---------- lines from items ----------
const endOf = (i) => {
  if (!i.date || !isIsoDate(i.date) || !i.url) return null;
  // a package's date is the day its deprecation was read, not an end date
  if (i.kind === 'package') return null;
  if (i.kind === 'runtime' || i.kind === 'library') return i.status === 'unknown' ? null : { date: i.date, source: i.url, label: sourceLabel(i.url) };
  return i.status === 'ended' || i.status === 'scheduled' ? { date: i.date, source: i.url, label: sourceLabel(i.url) } : null;
};
function sourceLabel(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'source'; }
}
function placeOf(i, from) {
  if (from === 'watch') return { from, text: 'company you watch' };
  if (i.kind === 'runtime') return { from, text: `code${i.where ? `: ${i.where}` : ''} (${i.name} ${i.version || ''})`.replace(/\s+\)/, ')') };
  if (i.kind === 'package') return { from, text: `code: ${i.eco || 'npm'} package ${i.name}${i.version ? ` ${i.version}` : ''}` };
  return { from, text: `code${i.where ? `: ${i.where}` : ''}` };
}
function lineFromItem(i, from, opts) {
  const kind = i.kind === 'api' && /^model:/.test(i.key || '') ? 'model' : i.kind;
  const domain = i.domain || i.dom || (i.kind === 'api' && opts.hosts?.[String(i.key || '').replace(/^api:/, '')]) || null;
  const switchTo = i.kind === 'tool'
    ? (ALTERNATIVES[i.cat] || []).filter((a) => normName(a.name) !== normName(i.name)).slice(0, 3).map((a) => ({ name: a.name, url: a.url }))
    : replacementsFor(i, opts);
  return {
    name: i.name,
    what: i.kind === 'tool' ? (CATS[i.cat]?.label || 'Outside tool') : (KIND_WHAT[kind] || 'Other'),
    kind,
    domain: domain ? cleanVendorDomain(domain) : null,
    places: [from === 'website' ? { from, text: `website ${i.site || ''}${i.evidence ? ` (${clip(i.evidence, 60)})` : ''}`.trim() } : placeOf(i, from)],
    versions: i.version ? [i.version] : [],
    status: i.status || 'unknown',
    end: endOf(i),
    switch_to: switchTo,
    notes: i.note ? [clip(i.note, 300)] : [],
    keys: [i.key],
    renewal: '',
    cost: null,
    owner: '',
  };
}
function lineFromTool(t) {
  const end = t.end_date ? { date: t.end_date, source: t.end_source || '', label: t.end_source ? sourceLabel(t.end_source) : 'your entry' } : null;
  return {
    name: t.name,
    what: HAND_CATEGORIES[t.category] || HAND_CATEGORIES.tool,
    kind: 'hand',
    domain: t.website || null,
    places: [{ from: 'you', text: 'added by you' }],
    versions: [],
    status: 'hand',
    end,
    switch_to: [],
    notes: [],
    keys: [`hand:${t.id}`],
    tool_id: t.id,
    renewal: t.renewal || '',
    cost: typeof t.cost === 'number' ? t.cost : null,
    owner: t.owner || '',
  };
}

// keys that make two lines the same thing: the company's domain, and the name with its noise taken out
function sameKeys(l) {
  const k = new Set();
  const n = normName(l.name);
  if (n.length >= 3) k.add(`n:${n}`);
  if (l.domain) { k.add(`d:${l.domain}`); const lab = normName(domainLabel(l.domain)); if (lab.length >= 3 && l.kind !== 'package') k.add(`n:${lab}`); }
  return [...k];
}
function merge(a, b) {
  a.places.push(...b.places.filter((p) => !a.places.some((x) => x.text === p.text)));
  for (const v of b.versions) if (!a.versions.includes(v)) a.versions.push(v);
  a.status = worse(a.status === 'hand' && b.status !== 'hand' ? b.status : a.status, b.status === 'hand' ? a.status : b.status);
  if (b.end && (!a.end || b.end.date < a.end.date)) a.end = b.end;
  for (const s of b.switch_to) if (!a.switch_to.some((x) => x.name === s.name)) a.switch_to.push(s);
  for (const n of b.notes) if (!a.notes.includes(n)) a.notes.push(n);
  a.keys.push(...b.keys);
  if (!a.domain && b.domain) a.domain = b.domain;
  if (!a.renewal && b.renewal) a.renewal = b.renewal;
  if (a.cost === null && b.cost !== null) a.cost = b.cost;
  if (!a.owner && b.owner) a.owner = b.owner;
  if (!a.tool_id && b.tool_id) a.tool_id = b.tool_id;
  // the hand-added name wins (it is what the company calls it); else the code's outside-service name
  if (b.kind === 'hand') { a.name = b.name; a.what = b.what; }
  if (a.kind === 'package' && b.kind !== 'package') { a.kind = b.kind; a.name = b.name; a.what = b.what; }
  return a;
}
/** Stable id of a line, for owners saved by the user. */
const lineId = (l) => (l.tool_id ? `hand:${l.tool_id}` : l.domain ? `d:${l.domain}` : `n:${normName(l.name) || l.keys[0]}`);

/**
 * input: { project, result, site: { project, result } | null, tools: [], owners: {}, hosts: { apiId: domain },
 *          apiOptions, packageReplacements, today: 'yyyy-mm-dd' }
 * -> { lines, counts, timeline, monthly_total, sources }
 */
export function dependencyList(input) {
  const today = input.today || new Date().toISOString().slice(0, 10);
  const opts = { hosts: input.hosts || {}, apiOptions: input.apiOptions || {}, packageReplacements: input.packageReplacements || {} };
  const raw = [];
  const own = input.project;
  const ownFrom = own?.kind === 'site' ? 'website' : 'code';
  const siteOf = (p) => { if (p?.kind !== 'site') return ''; try { return new URL(p.target).hostname.replace(/^www\./, ''); } catch { return p.name; } };   // the whole host: shop.example.com
  for (const i of input.result?.items || []) {
    if (i.kind === 'game') continue;
    raw.push(lineFromItem({ ...i, site: siteOf(own) }, i.kind === 'vendor' ? 'watch' : ownFrom, opts));
  }
  if (input.site?.result && input.site.project?.id !== own?.id) {
    for (const i of input.site.result.items || []) if (i.kind === 'library' || i.kind === 'tool') raw.push(lineFromItem({ ...i, site: siteOf(input.site.project) }, 'website', opts));
  }
  for (const t of input.tools || []) raw.push(lineFromTool(t));

  // union by shared keys
  const lines = [];
  const byKey = new Map();
  for (const l of raw) {
    const ks = sameKeys(l);
    const hits = [...new Set(ks.map((k) => byKey.get(k)).filter(Boolean))];
    let target = hits[0] || null;
    if (target) merge(target, l);
    for (const other of hits.slice(1)) { merge(target, other); lines.splice(lines.indexOf(other), 1); for (const [k, v] of byKey) if (v === other) byKey.set(k, target); }
    if (!target) { target = l; lines.push(l); }
    for (const k of [...ks, ...sameKeys(target)]) byKey.set(k, target);
  }
  const owners = input.owners || {};
  for (const l of lines) {
    l.id = lineId(l);
    if (owners[l.id] && !l.tool_id) l.owner = owners[l.id];
    l.health = HEALTH_WORDS[l.status] || l.status;
    l.days_left = l.end ? daysBetween(today, l.end.date) : null;
    l.when = !l.end ? 'unknown' : l.days_left < 0 || l.status === 'ended' ? 'past' : l.days_left <= SOON_DAYS ? 'soon' : 'later';
    if (l.status === 'ended' && !l.end) l.when = 'past';
    l.switch_to = l.switch_to.slice(0, 4);
    l.versions = l.versions.slice(0, 6);
  }
  const rank = { past: 0, soon: 1, later: 2, unknown: 3 };
  lines.sort((a, b) => rank[a.when] - rank[b.when] || (a.days_left ?? 1e9) - (b.days_left ?? 1e9) || ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
  const counts = { all: lines.length, past: 0, soon: 0, later: 0, unknown: 0 };
  for (const l of lines) counts[l.when]++;
  const costs = lines.filter((l) => typeof l.cost === 'number');
  return {
    version: DEPENDENCIES_VERSION,
    today,
    lines,
    counts,
    timeline: timeline(lines, today),
    monthly_total: costs.length ? Math.round(costs.reduce((s, l) => s + l.cost, 0) * 100) / 100 : null,
    sources: {
      code: own && own.kind !== 'site' ? { name: own.name, checked_at: input.result?.checked_at || null } : null,
      website: own?.kind === 'site' ? { name: own.name, checked_at: input.result?.checked_at || null } : input.site?.project ? { name: input.site.project.name, checked_at: input.site.result?.checked_at || null } : null,
      hand: (input.tools || []).length,
    },
  };
}

/** The next 12 months, month by month: ends (with their source) and renewals. */
export function timeline(lines, today) {
  const start = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  const months = [];
  for (let k = 0; k < 12; k++) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + k, 1));
    months.push({ month: d.toISOString().slice(0, 7), events: [] });
  }
  const at = new Map(months.map((m) => [m.month, m]));
  for (const l of lines) {
    if (l.end && l.end.date >= today) at.get(l.end.date.slice(0, 7))?.events.push({ type: 'end', date: l.end.date, id: l.id, name: l.name, source: l.end.source, label: l.end.label });
    if (l.renewal && l.renewal >= today) at.get(l.renewal.slice(0, 7))?.events.push({ type: 'renewal', date: l.renewal, id: l.id, name: l.name, source: '', label: 'your entry' });
  }
  for (const m of months) m.events.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return months;
}

const csvCell = (v) => { const s = String(v ?? ''); if (/^-?\d+(\.\d+)?$/.test(s)) return s; return /[",\n\r]/.test(s) || /^[=+\-@\t]/.test(s) ? `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
export function dependenciesCsv(list, meta = {}) {
  const head = ['name', 'what_it_is', 'where_seen', 'versions', 'health', 'end_date', 'end_date_source', 'days_left', 'renewal', 'monthly_cost', 'switch_to', 'owner', 'price_and_plan_changes', 'notes'];
  const rows = list.lines.map((l) => [
    l.name, l.what, l.places.map((p) => p.text).join('; '), l.versions.join('; '), l.health,
    l.end ? l.end.date : '', l.end ? (l.end.source || 'your entry') : '', l.days_left ?? '', l.renewal, l.cost ?? '',
    l.switch_to.map((s) => s.name).join('; '), l.owner, (l.price_changes || []).map((c) => `${c.text} (${c.before} to ${c.after}, ${c.page})`).join(' | '), l.notes.join(' | '),
  ]);
  const lines = [head, ...rows].map((r) => r.map(csvCell).join(','));
  if (meta.project) lines.unshift(`# Scriptsold: everything ${meta.project} depends on, ${list.today}. A date is shown only with its source; an empty end date means none is known.`);
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Items the register and the exit plans read (row 6256): the project's own items, plus the linked website's libraries
 * and tools and the hand-added tools, each once. Hand tools become kind 'tool' items with hand: true.
 */
export function registerItems(result, { site = null, tools = [], today } = {}) {
  const items = [...(result?.items || [])];
  const seen = new Set(items.map((i) => i.key));
  for (const i of site?.items || []) if ((i.kind === 'library' || i.kind === 'tool') && !seen.has(i.key)) { seen.add(i.key); items.push({ ...i, where: i.where || `website ${site.name || ''}`.trim() }); }
  const day = today || new Date().toISOString().slice(0, 10);
  for (const t of tools || []) {
    const key = `hand:${t.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const status = t.end_date ? (t.end_date < day ? 'ended' : 'scheduled') : 'unknown';
    items.push({ key, kind: 'tool', hand: true, name: t.name, version: '', cat: t.category, domain: t.website || '', status, date: t.end_date || '', url: t.end_source || '', note: [`Added by you (${HAND_CATEGORIES[t.category] || 'tool'})`, t.end_date && !t.end_source ? 'end date is your entry' : '', t.owner ? `owner ${t.owner}` : ''].filter(Boolean).join('; '), where: 'added by you' });
  }
  return { ...(result || {}), items };
}
