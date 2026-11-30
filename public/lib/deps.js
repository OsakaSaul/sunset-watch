// Reads package names out of a package.json or a requirements.txt, and matches them to the services whose package
// names are recorded (`packages` in the registry). Pure functions: no page, no network.
const NPM_SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
export const normalizeNpm = (name) => String(name).trim().toLowerCase();
// PyPI names ignore case and treat runs of - _ . as one dash.
export const normalizePypi = (name) => String(name).trim().toLowerCase().replace(/[-_.]+/g, '-');
const REQ_LINE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,._-]+\])?\s*((===|==|>=|<=|~=|!=|<|>)\s*[A-Za-z0-9.*+!_-]+(\s*,\s*(===|==|>=|<=|~=|!=|<|>)\s*[A-Za-z0-9.*+!_-]+)*)?\s*(;[^#]*)?(#.*)?$/;
const SKIP_REQ = /^(-[a-zA-Z-]|--|git\+|https?:|\.|\/)/;
function parseJsonObject(text) {
  const t = String(text).trim();
  if (!t.startsWith('{')) return null;
  try {
    const v = JSON.parse(t);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
// 'package.json' | 'requirements.txt' | 'code'
export function sniff(text) {
  const obj = parseJsonObject(text);
  if (obj && (NPM_SECTIONS.some((k) => obj[k] && typeof obj[k] === 'object') || ('name' in obj && 'version' in obj))) return 'package.json';
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !SKIP_REQ.test(l));
  if (lines.length && lines.every((l) => REQ_LINE.test(l))) return 'requirements.txt';
  return 'code';
}
// [{ name, section }] with names normalised for npm
export function parsePackageJson(text) {
  const obj = parseJsonObject(text);
  if (!obj) return [];
  const out = [];
  for (const section of NPM_SECTIONS) {
    const deps = obj[section];
    if (!deps || typeof deps !== 'object') continue;
    for (const name of Object.keys(deps)) out.push({ name: normalizeNpm(name), section });
  }
  return out;
}
// [{ name, line }] with names normalised for PyPI; line numbers start at 1
export function parseRequirements(text) {
  const out = [];
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const l = raw.trim();
    if (!l || l.startsWith('#') || SKIP_REQ.test(l)) return;
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(l);
    if (m) out.push({ name: normalizePypi(m[1]), line: i + 1 });
  });
  return out;
}
// registry apis -> [{ id, name, reasons }] for the package names that are recorded for a service
export function matchPackages(kind, parsed, apis) {
  const found = new Map();
  for (const a of apis) {
    if (!a.packages) continue;
    const eco = kind === 'package.json' ? 'npm' : 'pypi';
    const names = (a.packages[eco] || []).map(kind === 'package.json' ? normalizeNpm : normalizePypi);
    for (const p of parsed) {
      if (!names.includes(p.name)) continue;
      const reason = kind === 'package.json' ? `package "${p.name}" in ${p.section}` : `package "${p.name}" on line ${p.line}`;
      const entry = found.get(a.id) || { id: a.id, name: a.name, reasons: [] };
      entry.reasons.push(reason);
      found.set(a.id, entry);
    }
  }
  return [...found.values()];
}
