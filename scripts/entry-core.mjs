// The pure part of `npm run entry`: add or update a service in the registry, and check the registry. Nothing here reads
// or writes a file. The caller passes the registry object and a fetch function (a fake one in tests), and gets back a new
// registry object and the text to write. A person reads the notice and decides; this code refuses what cannot be backed.
import { validateRegistry, isRealDate } from '../src/lib/registry.js';
import { fetchSource } from '../src/jobs/recheck.js';
import { containsQuote, readableText } from '../src/lib/text.js';
export const KEY_ORDER = ['id', 'name', 'status', 'date', 'effective', 'summary', 'status_note', 'source', 'quote', 'breaks', 'steps', 'successor', 'aliases', 'hosts', 'requirePath', 'hostPathHint', 'authHeaders', 'sdk', 'signs', 'packages', 'replacement_url', 'replacement_note', 'ambiguous', 'endpoints', 'history'];
// Fields a new entry may carry besides the required ones (what detection and the calendar pages use).
const EXTRA = ['breaks', 'steps', 'successor', 'aliases', 'hostPathHint', 'authHeaders', 'sdk', 'signs', 'ambiguous'];
export class EntryError extends Error {
  constructor(problems) {
    super(problems.join('\n'));
    this.name = 'EntryError';
    this.problems = problems;
  }
}
export function orderEntry(e) {
  const out = {};
  for (const k of KEY_ORDER) if (e[k] !== undefined) out[k] = e[k];
  for (const k of Object.keys(e)) if (!(k in out)) out[k] = e[k];
  return out;
}
// The canonical file format: two-space indent, one final newline. Entries keep the key order they have.
export const serialize = (registry) => `${JSON.stringify(registry, null, 2)}\n`;
const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };
// What the source says about this entry. Never throws; the answer says what happened.
export async function inspectSource(fetchImpl, url, quote) {
  const got = await fetchSource({ fetch: fetchImpl }, url, { robots: true });
  if (got.robots) return { reached: false, ok: false, note: got.why, quoteFound: null };
  if (got.error) return { reached: false, ok: false, note: `the source could not be read (${got.error})`, quoteFound: null };
  if (got.skipped) return { reached: true, ok: false, status: got.status, note: `the site asked to slow down (HTTP ${got.status})`, quoteFound: null };
  const ok = got.status >= 200 && got.status < 300;
  if (!ok) return { reached: true, ok: false, status: got.status, note: `the source answered HTTP ${got.status}`, quoteFound: null };
  return { reached: true, ok: true, status: got.status, finalUrl: got.finalUrl, quoteFound: quote ? containsQuote(readableText(got.body), quote) : null };
}
// The source triple (url, read date, quote) must be present and backed up, for a new entry and for every update.
async function checkSource({ source, quote }, { fetch: fetchImpl, today, override }) {
  const problems = [];
  if (!source || !source.url) problems.push('No source, no entry: a source address is needed.');
  else if (!isHttps(source.url)) problems.push('The source must be an https address.');
  if (!source || !source.read_on) problems.push('The date you read the source is needed (read_on, YYYY-MM-DD).');
  else if (!isRealDate(source.read_on)) problems.push('The read date must be a real date, YYYY-MM-DD.');
  else if (source.read_on > today) problems.push('The read date cannot be in the future.');
  if (typeof quote !== 'string' || !quote.trim()) problems.push('A verbatim quote from the notice is needed.');
  else if (quote.length < 10 || quote.length > 600) problems.push('The quote must be 10 to 600 characters.');
  if (problems.length) throw new EntryError(problems);
  const seen = await inspectSource(fetchImpl, source.url, quote);
  const report = { status: seen.status ?? null, quoteFound: seen.quoteFound, reached: seen.reached, note: seen.note || null };
  const notes = [];
  if (!seen.ok) notes.push(seen.note);
  else if (seen.quoteFound === false) notes.push('the quote was not found in the text of the source page');
  if (notes.length && !override) {
    throw new EntryError([...notes.map((n) => `Refused: ${n}.`), 'If you have read the notice yourself and the page cannot show it to this tool, run again with --override "the reason", which is stored with the entry.']);
  }
  return { report, overrideReason: notes.length ? override : null };
}
const today0 = () => new Date().toISOString().slice(0, 10);
function finish(registry, today) {
  const { problems, warnings } = validateRegistry(registry, { today });
  if (problems.length) throw new EntryError(problems.map((p) => `${p.id}: ${p.problem}`));
  return { registry, warnings: warnings.map((w) => `${w.id}: ${w.warning}`), text: serialize(registry) };
}
// input: { id, name, status, date?, summary, source: { url, read_on }, quote, hosts?, packages?, replacement_url?, replacement_note? }
export async function addEntry(registry, input, { fetch: fetchImpl, today = today0(), override = null } = {}) {
  if (registry.apis.some((a) => a.id === input.id)) throw new EntryError([`${input.id}: an entry with this id already exists. Use update.`]);
  const missing = ['id', 'name', 'status', 'summary'].filter((k) => !input[k]);
  if (missing.length) throw new EntryError(missing.map((k) => `${k} is needed.`));
  const { report, overrideReason } = await checkSource(input, { fetch: fetchImpl, today, override });
  const entry = { id: input.id, name: input.name, status: input.status, summary: input.summary, source: { url: input.source.url, read_on: input.source.read_on, ...(input.source.official ? { official: true } : {}) }, quote: input.quote, hosts: input.hosts || [], requirePath: input.requirePath === true };
  for (const k of EXTRA) if (input[k] !== undefined) entry[k] = input[k];
  if (input.date) entry.date = input.date;
  if (overrideReason) entry.source.override_reason = overrideReason;
  if (input.packages) entry.packages = input.packages;
  if (input.replacement_url) entry.replacement_url = input.replacement_url;
  if (input.replacement_note) entry.replacement_note = input.replacement_note;
  entry.endpoints = input.endpoints || [];
  const next = { ...registry, apis: [...registry.apis, orderEntry(entry)] };
  return { ...finish(next, today), report, entry: next.apis[next.apis.length - 1] };
}
// changes: { status?, date?, summary?, source: { url, read_on }, quote }. A new source triple is required: a status or a
// date never changes without the notice that says so. The old state goes onto the entry's history.
export async function updateEntry(registry, id, changes, { fetch: fetchImpl, today = today0(), override = null } = {}) {
  const at = registry.apis.findIndex((a) => a.id === id);
  if (at < 0) throw new EntryError([`${id}: there is no such entry.`]);
  const old = registry.apis[at];
  const { report, overrideReason } = await checkSource(changes, { fetch: fetchImpl, today, override });
  const changed = ['status', 'date', 'summary'].filter((k) => changes[k] !== undefined && changes[k] !== old[k]);
  const sourceChanged = changes.source.url !== old.source.url || changes.source.read_on !== old.source.read_on || changes.quote !== old.quote;
  if (!changed.length && !sourceChanged) throw new EntryError(['Nothing changes: the status, date, summary and source are the same as the entry has.']);
  const before = { status: old.status, date: old.date ?? null, summary: old.summary, source: old.source, quote: old.quote ?? null, replaced_on: today };
  const entry = { ...old, source: { url: changes.source.url, read_on: changes.source.read_on, ...(changes.source.official ? { official: true } : {}) }, quote: changes.quote, history: [...(old.history || []), before] };
  if (overrideReason) entry.source.override_reason = overrideReason;
  for (const k of ['status', 'summary', 'status_note']) if (changes[k] !== undefined) entry[k] = changes[k];   // row 7189: + status_note
  if (changes.date !== undefined) { if (changes.date === null || changes.date === '') delete entry.date; else entry.date = changes.date; }
  if (entry.status === 'moved') delete entry.date;
  const next = { ...registry, apis: registry.apis.map((a, i) => (i === at ? orderEntry(entry) : a)) };
  return { ...finish(next, today), report, entry: next.apis[at], changed };
}
export function checkEntries(registry, { today = today0() } = {}) {
  const { problems, warnings } = validateRegistry(registry, { today });
  return { problems: problems.map((p) => `${p.id}: ${p.problem}`), warnings: warnings.map((w) => `${w.id}: ${w.warning}`) };
}
