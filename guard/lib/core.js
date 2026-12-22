// What the guard knows: one function, checkApi(input, data), over the one registry (data/registry.json). Nothing here reads
// a file, the network or the clock of a machine it does not run on, and nothing logs the input. This file has no Node-only
// import, so the same code runs in the MCP server, in the hook and in the Worker (the badge).
import { browserRegistry } from '../../src/lib/browser-registry.js';
import { replacementState } from '../../src/lib/registry.js';
// Row 6228: the Scan page's detector (public/engine/detect.js plus AI model ids): the copy kept unchanged from
// scriptsold/src/detect.js cannot find a retired model, so server scans, the badge and the hook missed every one.
import { detect } from '../../public/scan/engine/detect.js';
import { matchPackages, normalizeNpm, normalizePypi, parsePackageJson, parseRequirements, sniff } from '../../public/lib/deps.js';
// data = { registry, links, view, baseline }: the registry and the checked FoxAPIs links, as plain objects.
export function makeData(registry, links) {
  return { registry, links, view: browserRegistry(registry), baseline: registry.copied ? registry.copied.baseline_ids : [] };
}
export const FOXAPIS_KEY_URL = 'https://foxapis.com/signup?from=scriptsold';
export const MAX_INPUT = 20000;
const todayUtc = () => new Date().toISOString().slice(0, 10);
const STATUS = { ended: 'dead', scheduled: 'deprecated', moved: 'deprecated' };
const RANK = { dead: 2, deprecated: 1, unlisted: 0 };
function foxapisBlock(entry, data, endpointId) {
  const state = replacementState(entry, data.baseline);
  if (state.state === 'none' && !(entry.endpoints || []).some((e) => e.mapping)) return null;
  const mapped = (entry.endpoints || []).filter((e) => e.mapping && e.mapping.foxapis && (!endpointId || e.id === endpointId));
  const use = mapped.length ? mapped : (entry.endpoints || []).filter((e) => e.mapping && e.mapping.foxapis);
  if (!use.length) return null;
  const endpoints = use.slice(0, 5).map((e) => {
    const link = data.links.endpoints.find((l) => l.path === e.mapping.foxapis.path);
    return { replaces: e.oldPath || e.name, method: e.mapping.foxapis.method, path: e.mapping.foxapis.path, link: link ? link.url : null };
  });
  const alt = data.links.alternatives.find((a) => a.api === entry.id);
  const unverified = state.state === 'unverified';
  return {
    endpoints,
    comparison_link: alt ? alt.url : null,
    key_signup: FOXAPIS_KEY_URL,
    details_page: state.hasPage ? state.pageUrl : null,
    verified: !unverified,
    note: unverified ? state.note : null,
  };
}
export function describe(entry, data, matchedBy, today = todayUtc(), endpointId = null) {
  const status = STATUS[entry.status];
  const datePassed = entry.status === 'scheduled' && entry.date < today;
  const foxapis = foxapisBlock(entry, data, endpointId);
  const successor = entry.successor ? { name: entry.successor.name, url: entry.successor.url, note: entry.successor.note || null } : null;
  const when = entry.status === 'ended' ? `ended on ${entry.date}` : entry.status === 'scheduled' ? (datePassed ? `was scheduled to end on ${entry.date}; that date has passed, so check the notice` : `ends on ${entry.date}`) : 'has moved or changed, and no end date is published';
  return {
    id: entry.id,
    name: entry.name,
    status,
    registry_status: entry.status,
    shutdown_date: entry.date || null,
    date_passed: datePassed,
    summary: entry.summary,
    notice: { url: entry.source.url, read_on: entry.source.read_on, official: entry.source.official === true, quote: entry.quote || null },
    replacement: { foxapis, vendor: successor, none: !foxapis && !successor },
    matched_by: matchedBy,
    status_note: entry.status_note || null,
    message: `${entry.name} is ${status}: it ${when}.${entry.status_note ? ` Note: ${entry.status_note}.` : ''}`,
  };
}
const aliasHit = (entry, lc) => (entry.aliases || []).find((a) => lc.includes(a.toLowerCase()));
// A bare word or two with no code in it: a service name, an id or a package.
const looksLikeName = (t) => t.length <= 200 && !/[(){};=<>]|=>|\n/.test(t);
const PIP = /\bpip3?\s+install\s+(.+)/i;
const NPM = /\b(?:npm|yarn|pnpm)\s+(?:i|install|add)\s+(.+)/i;
function installNames(text) {
  const out = { npm: [], pypi: [] };
  const m = NPM.exec(text);
  if (m) out.npm = m[1].split(/\s+/).filter((x) => x && !x.startsWith('-')).map((x) => normalizeNpm(x.replace(/@[^@/]+$/, '')));
  const p = PIP.exec(text);
  if (p) out.pypi = p[1].split(/\s+/).filter((x) => x && !x.startsWith('-')).map((x) => normalizePypi(x.replace(/\[.*$/, '').replace(/(==|>=|<=|~=|!=|<|>).*$/, '')));
  return out;
}
export function checkApi(input, data, { today = todayUtc() } = {}) {
  const text = String(input ?? '').slice(0, MAX_INPUT);
  const found = new Map(); // id -> { reasons, endpointId }
  const add = (id, reason, endpointId = null) => {
    const f = found.get(id) || { reasons: [], endpointId };
    if (!f.reasons.includes(reason)) f.reasons.push(reason);
    if (endpointId && !f.endpointId) f.endpointId = endpointId;
    found.set(id, f);
  };
  if (text.trim()) {
    for (const hit of detect(text, data.view)) add(hit.apiId, `code: ${(hit.evidence || [hit.kind]).join(', ')}`, hit.endpointId);
    const kind = sniff(text);
    if (kind === 'package.json') for (const m of matchPackages(kind, parsePackageJson(text), data.view.apis)) add(m.id, m.reasons[0]);
    else if (kind === 'requirements.txt') for (const m of matchPackages(kind, parseRequirements(text), data.view.apis)) add(m.id, m.reasons[0]);
    const inst = installNames(text);
    if (inst.npm.length) for (const m of matchPackages('package.json', inst.npm.map((name) => ({ name, section: 'install command' })), data.view.apis)) add(m.id, m.reasons[0]);
    if (inst.pypi.length) for (const m of matchPackages('requirements.txt', inst.pypi.map((name) => ({ name, line: 1 })), data.view.apis)) add(m.id, m.reasons[0].replace(' on line 1', ' in an install command'));
    const bare = /^[@a-z0-9][@a-z0-9._/-]*?(?:@[\w.^~<>=*-]+)?$/i.test(text.trim()) ? text.trim().replace(/^(@[^@/]+\/[^@]+|[^@]+)@[^@/]+$/, '$1') : null;
    if (bare) {
      for (const m of matchPackages('package.json', [{ name: normalizeNpm(bare), section: 'name' }], data.view.apis)) add(m.id, `package "${normalizeNpm(bare)}" (npm)`);
      for (const m of matchPackages('requirements.txt', [{ name: normalizePypi(bare), line: 1 }], data.view.apis)) add(m.id, `package "${normalizePypi(bare)}" (PyPI)`);
    }
    const lc = text.toLowerCase();
    for (const entry of data.registry.apis) {
      const alias = aliasHit(entry, lc);
      if (alias) add(entry.id, `text "${alias}"`);
      if (!found.has(entry.id) && looksLikeName(text) && (lc.includes(entry.id) || lc.includes(entry.name.toLowerCase()))) add(entry.id, 'matched by name');
    }
  }
  const matches = [...found.entries()].map(([id, f]) => describe(data.registry.apis.find((a) => a.id === id), data, f.reasons, today, f.endpointId))
    .sort((a, b) => RANK[b.status] - RANK[a.status] || String(a.shutdown_date).localeCompare(String(b.shutdown_date)));
  if (!matches.length) {
    return { status: 'unlisted', matches: [], message: 'No announced shutdown is on record for this. That does not mean it is live: only the services in the registry are known.', registry_entries: data.registry.apis.length };
  }
  const status = matches.reduce((s, m) => (RANK[m.status] > RANK[s] ? m.status : s), 'unlisted');
  return { status, matches, message: matches.length === 1 ? matches[0].message : `${matches.length} services matched; the worst status is ${status}.`, registry_entries: data.registry.apis.length };
}
