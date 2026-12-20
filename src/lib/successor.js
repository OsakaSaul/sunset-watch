// Row 6004 (2026-12-20): what to move to, only where a source names it. Pure functions, shared by the Worker's
// /scan/api/check (Scan page, CLI, Action, VS Code) and the MCP scan_dependencies tool.
//   nextLine:          for an ended or ending runtime or framework, the release line to move to, from endoflife.date's
//                      own cycle list: the newest line that is LTS now (Node, Django) or, for a product with no LTS
//                      (Python), the newest line still supported. Never a line that has not been released.
//   packageSuccessor:  for a deprecated package, the replacement its maintainer names in the deprecation message
//                      ("use X instead", "in favor of X", "is now X", "upgrade to version 7"), else a line of the
//                      reviewed table (data/package-replacements.json, each line with its source), else null.
// No guessing: a message that names nothing and a package not in the table give null ("no named replacement").

const dead = (c, todayIso) => c.eol === true || (typeof c.eol === 'string' && c.eol <= todayIso);
const released = (c, todayIso) => !c.releaseDate || c.releaseDate <= todayIso;
const ltsNow = (c, todayIso) => c.lts === true || (typeof c.lts === 'string' && c.lts <= todayIso);

// cycles: endoflife.date's /api/<product>.json; current: the cycle in use (its .cycle). -> { cycle, latest, eol, lts } | null
export function nextLine(cycles, current, todayIso) {
  if (!Array.isArray(cycles) || !cycles.length) return null;
  const list = [...cycles].sort((a, b) => String(b.releaseDate || '').localeCompare(String(a.releaseDate || '')));
  const alive = list.filter((c) => !dead(c, todayIso) && released(c, todayIso));
  const hasLts = list.some((c) => c.lts);
  const pick = (hasLts ? alive.filter((c) => ltsNow(c, todayIso)) : alive)[0];
  if (!pick || (current && String(pick.cycle) === String(current.cycle))) return null;
  return { cycle: String(pick.cycle), latest: pick.latest || null, eol: typeof pick.eol === 'string' ? pick.eol : null, lts: hasLts };
}

// Row 6041: the release line a Fix-it upgrade moves to: the LOWEST line (fewest breaking changes) that is released, LTS
// where the product has LTS lines, newer than the one in use, and supported for at least MIN_DAYS more days. Falls back
// to nextLine when no line is supported that long.
export const MIN_DAYS = 180;
export function upgradeLine(cycles, current, todayIso) {
  if (!Array.isArray(cycles) || !cycles.length) return null;
  const hasLts = cycles.some((c) => c.lts);
  const far = new Date(Date.parse(todayIso) + MIN_DAYS * 86400000).toISOString().slice(0, 10);
  const newer = (c) => !current?.releaseDate || !c.releaseDate || c.releaseDate > current.releaseDate;
  const ok = cycles
    .filter((c) => released(c, todayIso) && (!hasLts || ltsNow(c, todayIso)) && newer(c) && String(c.cycle) !== String(current?.cycle ?? ''))
    .filter((c) => c.eol === false || c.eol === undefined || c.eol === null || (typeof c.eol === 'string' && c.eol > far))
    .sort((a, b) => String(a.releaseDate || '').localeCompare(String(b.releaseDate || '')));
  const pick = ok[0];
  if (!pick) return nextLine(cycles, current, todayIso);
  return { cycle: String(pick.cycle), latest: pick.latest || null, eol: typeof pick.eol === 'string' ? pick.eol : null, lts: hasLts };
}

// "Node.js 24 (LTS), supported until 2028-04-30"
export function nextLineText(productName, next) {
  if (!next) return null;
  return `${productName} ${next.cycle}${next.lts ? ' (LTS)' : ''}${next.latest ? `, latest ${next.latest}` : ''}, ${next.eol ? `supported until ${next.eol}` : 'no end date set yet'}`;
}

const NAME = String.raw`(?:@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*`;
const STOP = new Set(['the', 'a', 'an', 'it', 'this', 'that', 'these', 'version', 'versions', 'newer', 'latest', 'native', 'built-in', 'instead', 'one', 'your', 'our', 'something', 'another', 'other', 'modern', 'current', 'node', 'nodejs', 'http', 'https', 'www']);
const q = (re) => new RegExp(re.replace(/NAME/g, `[\`'"]?(${NAME})[\`'"]?`), 'i');
const NAMED = [
  q(String.raw`\buse\s+NAME(?:\s*(?:,|or|and)\s*NAME)?\s+instead\b`),
  q(String.raw`\bplease\s+(?:use|switch to|migrate to)\s+NAME(?:\s*(?:,|or|and)\s*NAME)?`),
  q(String.raw`\bin\s+favou?r\s+of\s+NAME`),
  q(String.raw`\b(?:replaced|superseded)\s+by\s+NAME`),
  q(String.raw`\b(?:moved|renamed|migrated)\s+to\s+NAME`),
  q(String.raw`\bis\s+now\s+NAME`),
  q(String.raw`\bcheck\s+out\s+NAME(?!\s*:)`),
];
// "update to uuid@latest", "use uuid@11": a package and version the maintainer names (all of them, in order).
const PINNED = new RegExp(String.raw`\b(?:use|update to|upgrade to|switch to|migrate to|install)\s+[\`'"]?(${NAME})@(latest|next|\^?\d+[\w.]*)`, 'gi');
const UPGRADE = /\bupgrade\s+to\s+(?:version\s+|v)?(\d+(?:\.\d+){0,2})(?:\.x)?(?:\s+or\s+(?:higher|later|newer|above))?/i;
const sentenceOf = (msg, index) => {
  const start = Math.max(msg.lastIndexOf('. ', index) + 1, 0);
  const end = msg.indexOf('. ', index);
  return msg.slice(start, end < 0 ? msg.length : end + 1).trim();
};

// The maintainer's own words. -> { names: [...], upgrade: '7' | null, said, from: 'message' } | null
export function namedInMessage(message, ownName) {
  const msg = String(message || '').replace(/\s+/g, ' ').trim();
  if (!msg) return null;
  for (const re of NAMED) {
    const m = re.exec(msg);
    if (!m) continue;
    const names = m.slice(1).filter(Boolean).map((n) => n.replace(/[.,;:]+$/, '')).filter((n) => !STOP.has(n.toLowerCase()) && n.toLowerCase() !== String(ownName || '').toLowerCase());
    if (names.length) return { names: [...new Set(names)], upgrade: null, said: sentenceOf(msg, m.index), from: 'message' };
  }
  const pins = [...msg.matchAll(PINNED)];
  if (pins.length) {
    const other = [...new Set(pins.map((m) => m[1]).filter((n) => n.toLowerCase() !== String(ownName || '').toLowerCase()))];
    const said = [...new Set(pins.map((m) => sentenceOf(msg, m.index)))].join(' ');
    return { names: other, upgrade: other.length ? null : pins.map((m) => m[2]).join(' or '), said, from: 'message' };
  }
  const u = UPGRADE.exec(msg);
  if (u) return { names: [], upgrade: u[1], said: sentenceOf(msg, u.index), from: 'message' };
  return null;
}

// table: data/package-replacements.json's `packages` ({ "npm:request": { names, text, source, read_on } }).
export function packageSuccessor(eco, name, message, table) {
  const own = namedInMessage(message, name);
  if (own) return own;
  const row = table && table[`${eco}:${name}`];
  if (row) return { names: [...(row.names || [])], upgrade: null, said: row.text, from: 'reviewed table', source: row.source, read_on: row.read_on };
  return null;
}

// One line for a report: "lru-cache (named in the deprecation message)", "uuid 7 or later (...)", the table's text.
export function successorText(name, s) {
  if (!s) return null;
  if (s.from === 'reviewed table' || s.from === 'maintainer') return s.said;
  if (s.names.length) return `${s.names.join(' or ')} (named in the maintainer's deprecation message)`;
  return `as the maintainer says: "${s.said}"`;
}
