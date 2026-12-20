// Copied from the scriptsold repo (src/resurrect.js, commit 744da3d) on 2026-12-19 for Fix-it PRs (cc_tasks row 5965). Shared helpers are
// copied between products, never imported across them. detect, emit, registry and util are the byte-identical copies in
// public/scan/engine/.
// Changes from the original: `return <call>` blocks keep their return (or are left alone), JS calls without await are
// left alone (both row 5965), and option { redact: false } keeps the code as written (a Fix-it pull request must not replace
// the owner's values with <redacted>); the default stays true.
// Row 6033 (2026-12-20): a call to a dead API whose vendor names a successor is first rewritten to that successor by a
// deterministic rule (./successors.js, rules in ./successor-rules.js); the FoxAPIs mapping is used only when no rule
// rewrites the call. A rule that cannot account for the whole call leaves it as written (same rule as before).
// The engine: detect, map, generate. Pure, no I/O, no network, no dependencies.
// Works in Node and in the browser.

import { detect } from '../../../public/scan/engine/detect.js';
import { redact } from './redact.js';
import { findBlock, extractParam } from './blocks.js';
import { detectLanguage, commentLine, leadingWhitespace } from '../../../public/scan/engine/util.js';
import { emitSplice, emitStandalone, statusPhrase } from '../../../public/scan/engine/emit.js';
import { fieldRows } from './fieldtable.js';
import { successorRule, applySuccessor, applyLineRule } from './successors.js';
import { creditsText, copyNote, isUnverified } from '../../../public/scan/engine/registry.js';

export const MAX_INPUT_BYTES = 100 * 1024;
export const MARKER = 'RESURRECT: no FoxAPIs equivalent';
// For a mapping marked unverified: the code is not rewritten to an endpoint the published contract does not list.
export const UNVERIFIED_MARKER = 'RESURRECT: the FoxAPIs replacement is unverified, so this call is left as it is';
const SPLICEABLE = new Set(['js', 'ts', 'py', 'curl']);

export function statusLabel(api) {
  if (api.status === 'ended') return `shut down on ${api.date}`;
  if (api.status === 'scheduled') return `ending on ${api.date}`;
  return 'moved into another product (no end date published)';
}

function collectInputs(mapping, blockText, language) {
  const inputs = {};
  for (const b of mapping.body) {
    if (!b.fromOld) continue;
    const hit = extractParam(blockText, b.fromOld);
    if (!hit) continue;
    if (hit.kind === 'literal') inputs[b.inputs[0]] = hit;
    else inputs[b.inputs[0]] = { ...hit, sameLanguage: language === 'js' || language === 'ts' || language === 'py' };
  }
  return inputs;
}

export function resurrect(input, { registry, catalog, language = 'auto', redact: doRedact = true } = {}) {
  const text = String(input ?? '');
  if (new TextEncoder().encode(text).length > MAX_INPUT_BYTES) {
    const e = new Error('Input is larger than 100 KB.');
    e.status = 413;
    throw e;
  }
  const red = doRedact ? redact(text) : { code: text, count: 0 };
  const code = red.code;
  const lang = detectLanguage(code, language);
  const lines = code.split('\n');
  const found = detect(code, registry);
  const apiById = new Map(registry.apis.map((a) => [a.id, a]));

  const result = {
    language: lang,
    matches: [],
    code,
    changes: [],
    unfilled: [],
    unmapped: [],
    snippets: [],
    notes: [],
    redactions: red.count,
  };
  if (red.count) result.notes.push(`${red.count} secret-looking value(s) were replaced with <redacted> before anything else ran.`);
  if (!found.length) {
    result.notes.push('no known dead API found');
    return result;
  }

  // one edit per block; applied bottom-up so earlier line numbers hold
  const edits = new Map();
  const helpers = new Set();
  const helperTexts = [];
  let seq = 0;
  const viaRule = new Map();   // block start -> the rule result for that block (several matches in one call)
  const noted = new Set();
  const note = (s) => {
    if (!noted.has(s)) {
      noted.add(s);
      result.notes.push(s);
    }
  };
  for (const m of found) {
    const api = apiById.get(m.apiId);
    const ep = m.endpointId ? api.endpoints.find((e) => e.id === m.endpointId) : null;
    const entry = {
      api: api.id,
      apiName: api.name,
      endpoint: ep ? ep.id : null,
      endpointName: ep ? ep.name : null,
      line: m.line + 1,
      kind: m.kind,
      evidence: m.evidence,
      status: api.status,
      label: statusLabel(api),
      date: api.date,
      source: api.source.url,
      mapped: Boolean(ep && ep.mapping),
    };
    if (api.ambiguous) note(`${api.name}: the same hosts are also used by a live product, so check that your code really calls the ended one.`);
    result.matches.push(entry);

    // Row 6033: the vendor's own successor first.
    const rule = successorRule(api.id);
    if (rule && rule.kind === 'line' && m.kind === 'sdk') {
      const r = applyLineRule(rule, lines[m.line]);
      if (r && r.ok) {
        edits.set(m.line, { start: m.line, end: m.line, text: r.text, kind: 'splice' });
        entry.replaced = true;
        entry.mapped = true;
        entry.successor = r.to;
        for (const c of r.changes) if (!result.changes.includes(c)) result.changes.push(c);
        for (const n of r.notes) note(n);
        continue;
      }
      entry.mapped = false;
      result.unmapped.push({ api: api.id, endpoint: null, reason: r ? r.reason : `${api.name}: this line is not one the rule rewrites.`, source: api.source.url });
      continue;
    }
    if (rule && rule.kind === 'url' && rule.addressOnly && m.kind === 'url') {
      const prev = viaRule.get(`line:${m.line}`);
      const r = prev || applySuccessor(rule, api, (edits.get(m.line)?.text) ?? lines[m.line], lang, { addressOnly: true });
      viaRule.set(`line:${m.line}`, r);
      if (r.ok) {
        if (!prev) {
          edits.set(m.line, { start: m.line, end: m.line, text: r.text, kind: 'splice' });
          for (const c of r.changes) if (!result.changes.includes(c)) result.changes.push(c);
          for (const n of r.notes) note(n);
        }
        entry.replaced = true;
        entry.mapped = true;
        entry.successor = r.to;
        continue;
      }
      if (!(ep && ep.mapping)) {
        entry.replaced = false;
        entry.mapped = false;
        result.unmapped.push({ api: api.id, endpoint: ep ? ep.id : null, reason: `${api.name} to ${rule.to}: left as it is because ${r.reason}.`, source: api.source.url });
        continue;
      }
    }
    if (rule && rule.kind === 'url' && !rule.addressOnly && m.kind === 'url') {
      const block = findBlock(lines, m.line, lang);
      const start = block.urlAssign ? Math.min(block.start, block.urlAssign.start) : block.start;
      const end = block.urlAssign ? Math.max(block.end, block.urlAssign.end) : block.end;
      let r = viaRule.get(start);
      if (!r) {
        r = block.complete && SPLICEABLE.has(lang)
          ? applySuccessor(rule, api, lines.slice(start, end + 1).join('\n'), lang)
          : { ok: false, reason: `the whole call could not be located in ${lang} code` };
        viaRule.set(start, r);
        if (r.ok) {
          edits.set(start, { start, end, text: r.text, kind: 'splice' });
          for (const c of r.changes) if (!result.changes.includes(c)) result.changes.push(c);
          for (const u of r.unfilled) if (!result.unfilled.some((x) => x.field === u.field && x.api === u.api)) result.unfilled.push(u);
          for (const n of r.notes) note(n);
          if (api.status !== 'ended') note(`${api.name}: ${statusLabel(api)}.`);
        }
      }
      if (r.ok) {
        entry.replaced = true;
        entry.mapped = true;
        entry.successor = r.to;
        continue;
      }
      if (!(ep && ep.mapping)) {
        entry.replaced = false;
        entry.mapped = false;
        result.unmapped.push({ api: api.id, endpoint: ep ? ep.id : null, reason: `${api.name} to ${rule.to}: left as it is because ${r.reason}.`, source: api.source.url });
        continue;
      }
      note(`${api.name}: not rewritten to ${rule.to} because ${r.reason}; the FoxAPIs replacement is used instead.`);
    }

    if (m.kind === 'sdk') {
      entry.mapped = false;
      result.unmapped.push({ api: api.id, endpoint: null, reason: `${api.name} SDK import found. The SDK is not rewritten; replace its calls by hand, or use the URL-based call so the engine can map it.`, source: api.source.url });
      continue;
    }
    if (!ep) {
      result.unmapped.push({ api: api.id, endpoint: null, reason: `The path is not one the engine knows for ${api.name}, so nothing is mapped.`, source: api.source.url });
      markUnmapped(edits, lines, findBlock(lines, m.line, lang).start, lang);
      continue;
    }
    if (!ep.mapping) {
      result.unmapped.push({ api: api.id, endpoint: ep.id, reason: ep.noEquivalentReason, source: api.source.url });
      markUnmapped(edits, lines, findBlock(lines, m.line, lang).start, lang);
      continue;
    }
    if (isUnverified(ep.mapping)) {
      // Honest first: no rewrite to an endpoint that is not confirmed. The reason names no endpoint path.
      const v = ep.mapping.verification;
      entry.mapped = false;
      entry.unverified = true;
      result.unmapped.push({ api: api.id, endpoint: ep.id, reason: `The FoxAPIs replacement for this call is unverified (${v.note.replace(/^unverified:\s*/, '')}, checked ${v.checked_on}), so the code is left as it is.`, source: api.source.url });
      markUnmapped(edits, lines, findBlock(lines, m.line, lang).start, lang, UNVERIFIED_MARKER);
      continue;
    }

    const block = findBlock(lines, m.line, lang);
    const blockText = lines.slice(block.start, block.end + 1).join('\n');
    const inputs = collectInputs(ep.mapping, blockText, lang);
    result.snippets.push({
      api: api.id,
      endpoint: ep.id,
      target: `${ep.mapping.foxapis.method} ${ep.mapping.foxapis.path}`,
      credits: creditsText(ep.mapping.foxapis, catalog),
      js: emitStandalone(api, ep, 'js'),
      py: emitStandalone(api, ep, 'py'),
      curl: emitStandalone(api, ep, 'curl'),
    });
    for (const p of ep.mapping.paramNotes) result.changes.push(`${api.name} ${ep.name}: ${p.old} -> ${p.new} (${p.note})`);
    for (const r of fieldRows(ep)) if (r.rule === 'null') result.unfilled.push({ field: r.old, reason: r.note, api: api.id, endpoint: ep.id });
    if (ep.mapping.result.kind !== 'old-shape') note(`${api.name} ${ep.name}: ${copyNote(ep.mapping.result)}`);
    if (api.status !== 'ended') note(`${api.name}: ${statusLabel(api)}.`);
    for (const b of ep.mapping.body) {
      if (b.required && !inputs[b.inputs[0]]) note(`${api.name} ${ep.name}: FoxAPIs needs ${b.to}; the old call did not have it, so a TODO placeholder was inserted. ${b.todo}.`);
    }

    // Fix-it (row 5965): a call written as `return <call>` keeps returning. Only `return <call>` and `return <call>.json()`
    // are rewritten; any other chain, and a JavaScript call without await (the new call needs an async function), is left
    // as it is, so a pull request never holds code that runs differently from what the owner wrote.
    let returnLine = null;
    let refuse = null;
    if (SPLICEABLE.has(lang) && block.complete && lang !== 'curl') {
      const isReturn = /^\s*return\b/.test(lines[block.start]) && !block.assignedTo;
      if (isReturn) {
        const tail = /\)\s*(\.json\(\))?\s*;?\s*$/.exec(blockText);
        if (!tail) refuse = 'it returns a value built from the call in a way the engine does not rewrite';
        else returnLine = lang === 'py' ? `return response${tail[1] ? '.json()' : ''}` : `return ${tail[1] ? 'await response.json()' : 'response'};`;
      }
      if ((lang === 'js' || lang === 'ts') && !/\bawait\b/.test(blockText)) refuse = 'the call is not awaited, and the new call needs an async function';
    }
    if (refuse) {
      entry.replaced = false;
      note(`${api.name} ${ep.name}: left as it is because ${refuse}. Use the generated snippet.`);
    } else if (SPLICEABLE.has(lang) && block.complete) {
      const indent = leadingWhitespace(lines[block.start]);
      seq += 1;
      const { helper, call: spliced } = emitSplice(api, ep, lang, inputs, block.assignedTo, indent, seq, helperTexts.length === 0, block.declKw);
      const call = returnLine ? `${spliced}\n${indent}${returnLine}` : spliced;
      edits.set(block.start, { start: block.start, end: block.end, text: call, kind: 'splice' });
      if (block.urlAssign) {
        const ua = block.urlAssign;
        edits.set(ua.start, { start: ua.start, end: ua.end, kind: 'splice', text: commentLine(lang, `RESURRECT: the old ${api.name} address that was here is replaced by the FoxAPIs call below.`, leadingWhitespace(lines[ua.start])) });
      }
      if (helper && !helpers.has(`${api.id}/${ep.id}`)) {
        helpers.add(`${api.id}/${ep.id}`);
        helperTexts.push(helper);
      }
      entry.replaced = true;
    } else {
      entry.replaced = false;
      note(`${api.name} ${ep.name}: the whole call could not be located in ${lang} code, so it was left as it is. Use the generated snippet.`);
    }
  }

  if (helperTexts.length) {
    const at = helperInsertIndex(lines, lang);
    edits.set(`helper:${at}`, { start: at, end: at, kind: 'marker', text: helperTexts.join('\n\n') + '\n' });
  }
  const order = [...edits.values()].sort((a, b) => b.start - a.start || (a.kind === 'splice' ? -1 : 1));
  const out = lines.slice();
  for (const e of order) {
    if (e.kind === 'marker') out.splice(e.start, 0, ...e.text.split('\n'));
    else out.splice(e.start, e.end - e.start + 1, ...e.text.split('\n'));
  }
  result.code = out.join('\n');
  return result;
}

// Helpers go after the import lines at the top of the file, or at the very top.
function helperInsertIndex(lines, lang) {
  const importRe = lang === 'py' ? /^(import\s|from\s+\S+\s+import\s)/ : /^(import\s|(const|let|var)\s+.*=\s*require\()/;
  let last = -1;
  for (let i = 0; i < Math.min(lines.length, 60); i += 1) {
    if (importRe.test(lines[i])) last = i;
    else if (lines[i].trim() === '' || /^\s*(#|\/\/)/.test(lines[i])) continue;
    else if (last >= 0 || !/^#!/.test(lines[i])) break;
  }
  return last + 1;
}

function markUnmapped(edits, lines, lineIdx, lang, marker = MARKER) {
  const prev = lineIdx > 0 ? lines[lineIdx - 1] : '';
  if (prev.includes(marker)) return;
  if (edits.has(lineIdx)) return;
  const indent = leadingWhitespace(lines[lineIdx]);
  edits.set(lineIdx, { start: lineIdx, end: lineIdx, kind: 'marker', text: commentLine(lang, marker, indent) });
}

export { detectLanguage, statusPhrase };
