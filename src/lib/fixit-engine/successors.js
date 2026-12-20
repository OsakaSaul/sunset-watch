// Vendor-successor rewrites (cc_tasks row 6033). Pure: no I/O, no network, no dependencies beyond the engine's own util.
// The rules live in ./successor-rules.js (data only). resurrect.js tries a rule here first ("the vendor's own successor
// first") and falls back to the FoxAPIs mapping only when no rule rewrites the call.
//
// One rule = one dead API -> the replacement its vendor names. A rule rewrites a call only when it can account for ALL of
// it: every address of the dead API in the call matches one of the rule's patterns, and every query or params key in the
// call is one the rule knows (renamed, kept or dropped). Anything else returns { ok: false, reason } and the call is left
// as written, so a pull request never holds a half-migrated call.
import { RULES } from './successor-rules.js';
import { commentLine, leadingWhitespace } from '../../../public/scan/engine/util.js';

const BY_API = new Map(RULES.map((r) => [r.api, r]));
// A template interpolation (${...}) counts as part of the address, so a call such as encodeURIComponent(q) inside it
// does not end the address early.
const URL_IN_TEXT = /((?:https?:)?\/\/)?((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})((?:\/(?:\$\{[^}]*\}|[^\s'"`)<>\\])*)?)/g;
const CALL_LANGS = new Set(['js', 'ts', 'py', 'curl']);

export const PREFIX = 'SCRIPTSOLD';
export const successorRule = (apiId) => BY_API.get(apiId) || null;
export const hasSuccessorRule = (apiId) => BY_API.has(apiId);
export const ruleIds = () => [...BY_API.keys()];

const hostOf = (h) => h.toLowerCase();
const onHosts = (host, hosts) => (hosts || []).some((x) => hostOf(host) === x || hostOf(host).endsWith(`.${x}`));

/** The comment lines a rewritten call carries: what it became, where that is documented, and the fields that changed. */
export function headerLines(rule, lang, indent, fields = rule.fields || []) {
  const out = [commentLine(lang, `${PREFIX}: ${rule.name} -> ${rule.to} (${rule.doc}).`, indent)];
  const lost = (fields || []).filter((f) => f.new == null).map((f) => f.old);
  const moved = (fields || []).filter((f) => f.new != null && f.new !== f.old).map((f) => `${f.old} -> ${f.new}`);
  if (moved.length) out.push(commentLine(lang, `${PREFIX}: response fields renamed: ${moved.join(', ')}.`, indent));
  if (lost.length) out.push(commentLine(lang, `${PREFIX}: no equivalent, now missing: ${lost.join(', ')}.`, indent));
  for (const t of rule.todo || []) out.push(commentLine(lang, `${PREFIX} TODO: ${t}`, indent));
  return out;
}

// Query string of one address: rename / keep / drop / add, or a refusal naming the first key the rule does not know.
function rewriteQuery(query, q) {
  if (!query) return addParams('', q);
  if (q.any) return addParams(query, q);   // a version change: every parameter means the same thing
  const parts = query.split('&').filter(Boolean);
  const out = [];
  for (const p of parts) {
    const eq = p.indexOf('=');
    const key = eq < 0 ? p : p.slice(0, eq);
    const val = eq < 0 ? '' : p.slice(eq);
    if (!/^[A-Za-z_$][\w.$-]*$/.test(key)) return { error: `the query part "${p.slice(0, 40)}" is built in a way the rule cannot read` };
    if ((q.drop || []).includes(key)) continue;
    const v = q.transform && Object.hasOwn(q.transform, key) ? transformValue(q.transform[key], val) : val;
    if (v == null) return { error: `the value of "${key}" is built in a way the rule cannot convert` };
    if (q.rename && Object.hasOwn(q.rename, key)) { out.push(`${q.rename[key]}${v}`); continue; }
    if ((q.keep || []).includes(key) || (q.transform && Object.hasOwn(q.transform, key))) { out.push(`${key}${v}`); continue; }
    if (q.set && Object.hasOwn(q.set, key)) continue;   // replaced by the value the rule sets
    return { error: `the parameter "${key}" has no known equivalent` };
  }
  return addParams(out.join('&'), q);
}
// '=Subject,From' -> '=subject,from' (OData property names: PascalCase in the old API, camelCase in the new one).
function transformValue(kind, val) {
  if (kind !== 'camelList') return val;
  if (!val.startsWith('=')) return val;
  const body = val.slice(1);
  if (!/^[A-Za-z0-9_,/%20 ]*$/.test(body)) return null;
  return `=${body.split(',').map((x) => x.replace(/(^|\/)([A-Z])/g, (_, a, c) => a + c.toLowerCase())).join(',')}`;
}
const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function addParams(query, q) {
  const add = Object.entries({ ...(q.set || {}), ...(q.add || {}) }).filter(([k]) => !new RegExp(`(^|&)${escapeRe(k)}=`).test(query));
  const extra = add.map(([k, v]) => `${k}=${v}`).join('&');
  if (!extra) return { query };
  // "...&key=" + value: the value is joined on after the string ends, so the added parameters go before that last one.
  const parts = query.split('&').filter(Boolean);
  if (parts.length && parts[parts.length - 1].endsWith('=')) {
    const last = parts.pop();
    return { query: [...parts, extra, last].join('&') };
  }
  return { query: [query, extra].filter(Boolean).join('&') };
}

// Keys inside a params / json / data object literal of the call, renamed in place; unknown keys refuse.
const JS_OBJ = /\b(?:params|data|json|body|qs|searchParams|form)\s*:\s*\{|\bnew\s+URLSearchParams\(\s*\{|\bstringify\(\s*\{/g;
const OBJ_START = { js: JS_OBJ, ts: JS_OBJ, py: /\b(?:params|data|json)\s*=\s*\{/g };
// Parameters handed over as a variable (params: opts, data=payload): the rule cannot see their keys.
const OPAQUE = { js: /\b(?:params|data|body|form|searchParams)\s*:\s*(?!JSON\b)[A-Za-z_$][\w$.]*\s*[,}\n]|\bnew\s+URLSearchParams\(\s*[A-Za-z_$]/, py: /\b(?:params|data|json)\s*=\s*[A-Za-z_][\w.]*\s*[,)\n]/ };
OPAQUE.ts = OPAQUE.js;
function balancedEnd(text, open) {
  let d = 0;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') { const j = text.indexOf(c, i + 1); if (j < 0) return -1; i = j; continue; }
    if (c === '{') d += 1;
    else if (c === '}') { d -= 1; if (d === 0) return i; }
  }
  return -1;
}
function rewriteObjects(text, lang, q) {
  const re = OBJ_START[lang];
  if (!re || !q) return { text };
  let out = '';
  let last = 0;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1;
    const close = balancedEnd(text, open);
    if (close < 0) return { error: 'a parameter object of the call does not close' };
    const inner = text.slice(open + 1, close);
    const r = renameTopKeys(inner, q);
    if (r.error) return { error: r.error };
    const rebuilt = r.text;
    out += text.slice(last, open + 1) + rebuilt;
    last = close;
    re.lastIndex = close;
  }
  return { text: out + text.slice(last) };
}

// The keys at the top level of an object body ("a: 1, 'b': x, nested: { c: 2 }"): renamed per the rule; a key the rule
// does not know refuses. Nested objects, lists, calls and strings are copied as written.
function renameTopKeys(inner, q) {
  let out = '';
  let depth = 0;
  let keyPos = true;
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i];
    if (c === '"' || c === "'" || c === '`') {
      if (depth === 0 && keyPos) {
        const m = /^(['"])([A-Za-z_$][\w$-]*)\1\s*:/.exec(inner.slice(i));
        if (m) {
          const to = keyTo(m[2], q);
          if (to.error) return to;
          out += `${m[1]}${to.key}${m[1]}`;
          i += m[2].length + 1;
          keyPos = false;
          continue;
        }
      }
      const j = inner.indexOf(c, i + 1);
      if (j < 0) return { error: 'a parameter object of the call has an open string' };
      out += inner.slice(i, j + 1);
      i = j;
      keyPos = false;
      continue;
    }
    if (depth === 0 && keyPos && /[A-Za-z_$]/.test(c)) {
      const m = /^([A-Za-z_$][\w$]*)\s*:/.exec(inner.slice(i));
      if (m) {
        const to = keyTo(m[1], q);
        if (to.error) return to;
        out += to.key;
        i += m[1].length - 1;
        keyPos = false;
        continue;
      }
      if (/^\.\.\./.test(inner.slice(i - 3, i))) return { error: 'the parameters are spread from another object, so the rule cannot see them all' };
    }
    if (c === '*' && depth === 0 && keyPos && inner[i + 1] === '*') return { error: 'the parameters are spread from another dict, so the rule cannot see them all' };
    if (c === '.' && depth === 0 && inner.slice(i, i + 3) === '...') return { error: 'the parameters are spread from another object, so the rule cannot see them all' };
    if ('{[('.includes(c)) depth += 1;
    else if (')]}'.includes(c)) depth -= 1;
    else if (c === ',' && depth === 0) keyPos = true;
    else if (!/\s/.test(c)) keyPos = keyPos && false;
    out += c;
  }
  return { text: out };
}
function keyTo(key, q) {
  if (q.any) return { key };
  if (q.transform && Object.hasOwn(q.transform, key)) return { error: `the value of "${key}" needs converting and it is passed as an object; write it in the address` };
  if ((q.drop || []).includes(key)) return { error: `the parameter "${key}" has no place in the replacement; remove it by hand first` };
  if (q.rename && Object.hasOwn(q.rename, key)) return { key: q.rename[key] };
  if ((q.keep || []).includes(key) || (q.set && Object.hasOwn(q.set, key))) return { key };
  return { error: `the parameter "${key}" has no known equivalent` };
}

// A per-address query rule adds to the rule-wide one (its renames, keeps, drops and set values win).
function mergeQuery(a = {}, b = {}) {
  return {
    rename: { ...(a.rename || {}), ...(b.rename || {}) },
    keep: [...(a.keep || []), ...(b.keep || [])],
    drop: [...(a.drop || []), ...(b.drop || [])],
    set: { ...(a.set || {}), ...(b.set || {}) },
    add: { ...(a.add || {}), ...(b.add || {}) },
    any: Boolean(a.any || b.any),
    transform: { ...(a.transform || {}), ...(b.transform || {}) },
  };
}

/**
 * Rewrites one call block (the lines of the statement, plus the line that assigns its address when that is separate).
 * -> { ok: true, text, changes, unfilled, notes } or { ok: false, reason }
 */
export function applySuccessor(rule, api, blockText, lang, { addressOnly = false } = {}) {
  if (!rule || rule.kind !== 'url') return { ok: false, reason: 'no address rule for this API' };
  if (!addressOnly && !CALL_LANGS.has(lang)) return { ok: false, reason: `the ${lang} language is not rewritten` };
  for (const r of rule.refuse || []) if (new RegExp(r.pattern, r.flags || '').test(blockText)) return { ok: false, reason: r.reason };
  for (const p of rule.pre || []) blockText = blockText.replace(new RegExp(p.from, p.flags || 'g'), p.to);
  const hosts = api.hosts || [];
  let seen = 0;
  let error = null;
  let objQuery = rule.query || null;
  const usedFields = [];
  const addFields = (list) => { for (const f of list || []) if (!usedFields.some((x) => x.old === f.old)) usedFields.push(f); };
  let text = blockText.replace(URL_IN_TEXT, (whole, scheme = '', host, path = '') => {
    if (error || !onHosts(host, hosts)) return whole;
    seen += 1;
    const addr = `${host}${path}`;
    if (path.replace(/\$\{[^}]*\}/g, '').includes('${')) { error = 'the address is built in a way the rule cannot read'; return whole; }
    for (const u of rule.urls) {
      const re = new RegExp(u.from, u.flags || '');
      const m = re.exec(addr);
      if (!m || m.index !== 0) continue;
      const rest = addr.slice(m[0].length);
      if (rest && !/^[?#]/.test(rest)) continue;
      const base = addr.slice(0, m[0].length).replace(re, u.to);
      let query = rest.startsWith('?') ? rest.slice(1).split('#')[0] : '';
      addFields(u.fields || rule.fields);
      const merged = mergeQuery(rule.query, u.query);
      objQuery = merged;
      const q = rewriteQuery(query, merged);
      if (q.error) { error = q.error; return whole; }
      query = q.query;
      return `${scheme}${base}${query ? `?${query}` : ''}`;
    }
    error = `the address ${addr.slice(0, 80)} is not one the rule maps`;
    return whole;
  });
  if (error) return { ok: false, reason: error };
  if (!seen) return { ok: false, reason: 'the address of the call is built outside the call, so the rule cannot see it' };
  const q0 = rule.query || {};
  const renames = Object.keys(q0.rename || {}).length || (q0.drop || []).length || (rule.urls || []).some((u) => u.query && (Object.keys(u.query.rename || {}).length || (u.query.drop || []).length));
  if (!addressOnly && renames && OPAQUE[lang] && OPAQUE[lang].test(text)) return { ok: false, reason: 'its parameters come from a variable, so the rule cannot check and rename them' };
  if (!addressOnly) {
    const objs = rewriteObjects(text, lang, objQuery);
    if (objs.error) return { ok: false, reason: objs.error };
    text = objs.text;
  }
  for (const s of rule.replace || []) {
    if (s.lang && !s.lang.includes(lang)) continue;
    text = text.replace(new RegExp(s.from, s.flags || 'g'), s.to);
  }
  const firstLine = blockText.split('\n')[0];
  const indent = leadingWhitespace(firstLine);
  // An address-only rule (an image address, say) changes the address in place and adds no comment: a comment line
  // could land inside markup or a template. Its notes go to the pull request text instead.
  const out = addressOnly ? text : [...headerLines(rule, lang, indent, usedFields), text].join('\n');
  const changes = (rule.paramNotes || []).map((p) => `${rule.name}: ${p}`);
  const unfilled = usedFields.filter((f) => f.new == null).map((f) => ({ field: f.old, reason: f.note || 'no equivalent in the replacement', api: rule.api, endpoint: null }));
  return { ok: true, text: out, changes, unfilled, notes: [...(rule.notes || [])], to: rule.to };
}

/** A line rule (workflow files): the matched line rewritten, or null when the rule does not change it. */
export function applyLineRule(rule, line) {
  if (!rule || rule.kind !== 'line') return null;
  for (const r of rule.refuse || []) if (new RegExp(r.pattern, r.flags || '').test(line)) return { ok: false, reason: r.reason };
  for (const l of rule.lines) {
    const re = new RegExp(l.from, l.flags || '');
    if (re.test(line)) return { ok: true, text: line.replace(re, l.to), notes: [...(rule.notes || [])], changes: (rule.paramNotes || []).map((p) => `${rule.name}: ${p}`), to: rule.to };
  }
  return null;
}
