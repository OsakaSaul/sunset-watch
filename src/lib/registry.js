// The registry: what a service is, how it is validated, and what changed between two versions.
// Pure functions. Nothing here reads a file or the network; callers pass the data in.
import { sha256Hex } from './crypto.js';

export const STATUSES = ['ended', 'scheduled', 'moved'];
export const PAGE_ORIGIN = 'https://scriptsold.com';
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

// JSON with sorted keys, so the same data always gives the same text (and the same hash).
export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
}

export function registryRev(registry) {
  return sha256Hex(canonicalJson(registry));
}

export function isRealDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

// Whole calendar days from `today` to `date`, both ISO dates, counted in UTC. Negative when `date` has passed.
export function daysLeft(date, today) {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

export function coverageCounts(registry) {
  const c = { total: 0, ended: 0, scheduled: 0, moved: 0 };
  for (const a of registry.apis) { c.total += 1; c[a.status] += 1; }
  return c;
}

// The facts an alert is about. Two states that are equal here cause no event.
export function stateOf(entry) {
  return {
    name: entry.name,
    status: entry.status,
    date: entry.date ?? null,
    summary: entry.summary,
    source_url: entry.source.url,
    source_read_on: entry.source.read_on,
    quote: entry.quote ?? null,
  };
}

// none | mapped | unverified, plus the link and note the alert shows (requirement 5).
// A starting (baseline) entry has a page on scriptsold.com; its state comes from the copied mapping.
// Any other entry has a replacement only when the maintainer recorded a replacement_url.
export function replacementState(entry, baselineIds = []) {
  const baseline = baselineIds.includes(entry.id);
  const pageUrl = baseline ? `${PAGE_ORIGIN}/dead/${entry.id}/` : null;
  if (baseline) {
    const mapped = (entry.endpoints || []).filter((e) => e.mapping);
    if (!mapped.length) return { state: 'none', url: null, note: null, hasPage: true, pageUrl };
    const unverified = mapped.every((e) => e.mapping.verification && e.mapping.verification.status === 'unverified');
    if (unverified) return { state: 'unverified', url: pageUrl, note: mapped[0].mapping.verification.note, hasPage: true, pageUrl };
    return { state: 'mapped', url: pageUrl, note: null, hasPage: true, pageUrl };
  }
  if (entry.replacement_url) return { state: 'mapped', url: entry.replacement_url, note: entry.replacement_note ?? null, hasPage: false, pageUrl: null };
  return { state: 'none', url: null, note: null, hasPage: false, pageUrl: null };
}

export function toServiceRow(entry, rev, nowIso, baselineIds = []) {
  const r = replacementState(entry, baselineIds);
  return {
    id: entry.id,
    name: entry.name,
    status: entry.status,
    date: entry.date ?? null,
    summary: entry.summary,
    source_url: entry.source.url,
    source_read_on: entry.source.read_on,
    quote: entry.quote ?? null,
    replacement_state: r.state,
    replacement_url: r.url,
    replacement_note: r.state === 'unverified' ? null : r.note,
    unverified_note: r.state === 'unverified' ? r.note : null,
    has_page: r.hasPage ? 1 : 0,
    registry_rev: rev,
    updated_at: nowIso,
  };
}

// The state held in a services row, in the shape of stateOf().
export function stateOfRow(row) {
  return {
    name: row.name,
    status: row.status,
    date: row.date ?? null,
    summary: row.summary,
    source_url: row.source_url,
    source_read_on: row.source_read_on,
    quote: row.quote ?? null,
  };
}

// Compares the services already in D1 with the registry and returns what to write:
// rows (one per entry) and events (new, update, source_moved). With seed: true (the very first sync) it
// returns no events, so starting the service never emails anyone about the starting data.
export async function diffRegistry(existingRows, registry, { seed = false, nowIso, rev }) {
  const byId = new Map(existingRows.map((r) => [r.id, r]));
  const baselineIds = registry.copied ? registry.copied.baseline_ids : [];
  const rows = [];
  const events = [];
  for (const raw of registry.apis) {
    const old = byId.get(raw.id);
    // Row 6136: the daily check marks a scheduled service ended once its date has passed and its notice still says so.
    // Until the registry file says ended too, a sync keeps it ended instead of turning it back (and emailing about it).
    const autoEnded = old && old.status === 'ended' && raw.status === 'scheduled' && raw.date && nowIso && raw.date < String(nowIso).slice(0, 10);
    const entry = autoEnded ? { ...raw, status: 'ended' } : raw;
    const row = toServiceRow(entry, rev, nowIso, baselineIds);
    rows.push(row);
    if (seed) continue;
    const next = stateOf(entry);
    let kind = null;
    let before = null;
    if (!old) {
      kind = 'new';
    } else {
      before = stateOfRow(old);
      if (before.status !== next.status || before.date !== next.date) kind = 'update';
      else if (before.source_url !== next.source_url) kind = 'source_moved';
    }
    if (kind) {
      const newHash = await sha256Hex(canonicalJson({ old: before, new: next }));
      events.push({ service_id: entry.id, kind, old_json: before ? canonicalJson(before) : null, new_json: canonicalJson(next), new_hash: newHash });
    }
  }
  return { rows, events };
}

const patternSpells = (sdk, name) => (sdk || []).some((p) => typeof p === 'string' && p.includes(name));
const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };

// Returns { problems, warnings }. A problem fails the tests and the entry command; a warning goes to the
// maintainer's digest (a scheduled date that has passed is never changed to ended by itself, 7.4).
export function validateRegistry(registry, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const problems = [];
  const warnings = [];
  const bad = (id, problem) => problems.push({ id, problem });
  if (!registry || !Array.isArray(registry.apis)) return { problems: [{ id: '*', problem: 'registry.apis is not an array' }], warnings };
  const baseline = new Set((registry.copied && registry.copied.baseline_ids) || []);
  const seen = new Set();
  for (const e of registry.apis) {
    const id = e && e.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) { bad(String(id), 'id must be lower-case letters, digits and hyphens'); continue; }
    if (seen.has(id)) bad(id, 'duplicate id');
    seen.add(id);
    if (typeof e.name !== 'string' || !e.name.trim()) bad(id, 'name is missing');
    if (!STATUSES.includes(e.status)) bad(id, `status must be one of ${STATUSES.join(', ')}`);
    if (typeof e.summary !== 'string' || !e.summary.trim()) bad(id, 'summary is missing');
    if (!e.source || !isHttps(e.source.url)) bad(id, 'source.url must be an https address');
    if (!e.source || !isRealDate(e.source.read_on)) bad(id, 'source.read_on must be a real ISO date');
    if (e.status === 'ended' || e.status === 'scheduled') {
      if (!isRealDate(e.date)) bad(id, `${e.status} needs a real ISO date`);
      else if (e.status === 'ended' && e.date > today) bad(id, `ended with a date in the future (${e.date})`);
      else if (e.status === 'scheduled' && e.date < today) warnings.push({ id, warning: `scheduled date ${e.date} has passed; check the notice and update the entry by hand` });
    } else if (e.status === 'moved' && e.date) {
      bad(id, 'moved has no end date');
    }
    if (!baseline.has(id)) {
      if (typeof e.quote !== 'string' || !e.quote.trim()) bad(id, 'a new entry needs a verbatim quote from its notice');
    }
    if (e.quote !== undefined && e.quote !== null && (typeof e.quote !== 'string' || e.quote.length < 10 || e.quote.length > 600)) bad(id, 'quote must be 10 to 600 characters');
    if (e.replacement_url !== undefined && e.replacement_url !== null && !isHttps(e.replacement_url)) bad(id, 'replacement_url must be an https address');
    if (e.signs !== undefined && (!Array.isArray(e.signs) || e.signs.some((s) => { try { return !s.pattern || !new RegExp(s.pattern) || (s.near !== undefined && !new RegExp(s.near)) || (s.lines !== undefined && !(s.lines > 0)); } catch { return true; } }))) bad(id, 'signs must be a list of { pattern, near, lines }');   // row 7162
    if (e.packages !== undefined) {
      for (const eco of ['npm', 'pypi']) {
        for (const name of (e.packages && e.packages[eco]) || []) {
          if (typeof name !== 'string' || !name) bad(id, `packages.${eco} holds a bad name`);
          else if (!patternSpells(e.sdk, name)) bad(id, `packages.${eco} name "${name}" is not spelled by any SDK pattern of this entry`);
        }
      }
    }
    for (const ep of e.endpoints || []) {
      const v = ep.mapping && ep.mapping.verification;
      if (v && (v.status !== 'unverified' || !v.note || !isHttps(v.source) || !isRealDate(v.checked_on))) bad(id, `endpoint ${ep.id}: verification needs status, note, https source and date`);
    }
    if (e.history !== undefined && !Array.isArray(e.history)) bad(id, 'history must be an array');
    if (e.source && e.source.official !== undefined && typeof e.source.official !== 'boolean') bad(id, 'source.official must be true or false');
    for (const k of ['breaks', 'steps']) {
      if (e[k] === undefined) continue;
      if (!Array.isArray(e[k]) || !e[k].length || e[k].some((s) => typeof s !== 'string' || s.trim().length < 10 || s.length > 500)) bad(id, `${k} must be a list of sentences of 10 to 500 characters`);
    }
    if (e.status_note !== undefined && (typeof e.status_note !== 'string' || e.status_note.trim().length < 10 || e.status_note.length > 300)) bad(id, 'status_note must be a sentence of 10 to 300 characters');
    if (e.aliases !== undefined && (!Array.isArray(e.aliases) || e.aliases.some((s) => typeof s !== 'string' || s.trim().length < 8))) bad(id, 'aliases must be strings of 8 or more characters');
    if (e.successor !== undefined) {
      const s = e.successor;
      if (!s || typeof s.name !== 'string' || !s.name.trim() || !isHttps(s.url) || (s.note !== undefined && typeof s.note !== 'string')) bad(id, 'successor needs a name and an https url');
    }
    if (e.status === 'scheduled' && (e.breaks || e.steps) && !(e.source && e.source.official)) bad(id, 'breaks and steps are only written from an official notice (source.official)');
  }
  for (const id of baseline) if (!seen.has(id)) bad(id, 'baseline id is missing from the registry');
  return { problems, warnings };
}
