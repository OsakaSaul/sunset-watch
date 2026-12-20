// Row 6033: one whole-file rewrite for one dead API, shared by the CLI's --fix preview and the VS Code quick fix.
// Fix-it pull requests use planFix (src/lib/fixit.js), which applies the same rule: every call to the API in the file is
// replaced in full, or the file is left exactly as it is. Pure: no file is read or written here.
import { resurrect } from './resurrect.js';
import { hasSuccessorRule } from './successors.js';

/**
 * The registry the rewrite engine runs with, holding one API: the entry from the rewrite registry when it has one (it
 * carries the FoxAPIs mappings), otherwise the entry from the watch registry (successor rules need only hosts and paths).
 */
export function rewriteRegistry(apiId, { registry, fixRegistry = null }) {
  const fromFix = (fixRegistry?.apis || []).find((a) => a.id === apiId);
  const fromWatch = (registry?.apis || []).find((a) => a.id === apiId);
  const api = fromFix || fromWatch;
  return { ...(registry || {}), apis: api ? [api] : [] };
}

/** Whether a rewrite exists for this API at all: a vendor-successor rule, or a FoxAPIs mapping. */
export function canRewriteApi(apiId, { fixRegistry = null } = {}) {
  if (hasSuccessorRule(apiId)) return true;
  return (fixRegistry?.apis || []).some((a) => a.id === apiId && (a.endpoints || []).some((e) => e.mapping));
}

/**
 * text: one file. -> null, or { code, notes, changes, unfilled: [field] } when every call to the API in it is replaced.
 */
export function rewriteFile(text, apiId, { registry, fixRegistry = null, maxBytes = 512 * 1024 } = {}) {
  if (!text || typeof text !== 'string' || text.length > maxBytes) return null;
  if (!canRewriteApi(apiId, { fixRegistry })) return null;
  const reg = rewriteRegistry(apiId, { registry, fixRegistry });
  if (!reg.apis.length) return null;
  let r;
  try { r = resurrect(text, { registry: reg, catalog: { endpoints: [] }, redact: false }); } catch { return null; }
  if (!r.matches.length || r.matches.some((m) => !m.replaced) || r.unmapped.length) return null;
  const code = r.code.endsWith('\n') || !text.endsWith('\n') ? r.code : `${r.code}\n`;
  if (code === text) return null;
  return { code, notes: r.notes || [], changes: r.changes || [], unfilled: (r.unfilled || []).map((u) => u.field) };
}
