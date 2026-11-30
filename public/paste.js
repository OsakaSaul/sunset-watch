// The paste check. This file is the only script that reads the paste box, and nothing here sends anything anywhere:
// it returns matches to the page, and the page submits only the ids of the services left ticked.
import { detect } from './engine/detect.js';
import { matchPackages, parsePackageJson, parseRequirements, sniff } from './lib/deps.js';
// -> { kind, matches: [{ id, name, reasons: [text] }] }
export function analyse(text, registry) {
  const kind = sniff(text);
  if (kind === 'package.json') return { kind, matches: matchPackages(kind, parsePackageJson(text), registry.apis) };
  if (kind === 'requirements.txt') return { kind, matches: matchPackages(kind, parseRequirements(text), registry.apis) };
  const byId = new Map();
  for (const hit of detect(text, registry)) {
    const api = registry.apis.find((a) => a.id === hit.apiId);
    if (!api) continue;
    const entry = byId.get(hit.apiId) || { id: api.id, name: api.name, reasons: [] };
    const where = hit.line !== undefined && hit.line !== null ? `line ${Number(hit.line) + 1}` : 'in your code';
    entry.reasons.push(`${where}: ${(hit.evidence || [hit.kind]).join(', ')}`);
    byId.set(api.id, entry);
  }
  return { kind, matches: [...byId.values()] };
}
export function pasteBox(doc) {
  return doc.getElementById('paste-text');
}
export function analysePage(doc, registry) {
  return analyse(pasteBox(doc).value, registry);
}
