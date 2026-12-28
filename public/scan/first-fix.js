// Row 6848: the top of a repository result: one sentence and one button. Pure (no page, no request): it takes what the scan
// already found and says what to do first, in the order of the risk score (score.js), and which button goes with it:
//   fixit  the Scriptsold Fix-it pull request, only for the kinds it really handles (src/api/fixit.js): on GitHub, an API whose
//          every call found has a drop-in replacement, or a Node.js / Python line past its end of life pinned in a file Fix-it changes
//   copy   the replacement call, the replacement model id, or the command that installs the fixed version
//   show   no fix that can be copied: the button goes to the finding, which has the options and sources
import { apiName } from './score.js';

const SEV_WORDS = { critical: 'critical', high: 'high', medium: 'medium', low: 'low' };
const base = (p) => String(p || '').split('/').pop().toLowerCase();
const cmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

// The lowest version that fixes every vulnerability with a known fix (each "fixed" is the first fixed version above the one in use).
export function fixedVersion(vulns, version) {
  const all = (vulns || []).map((v) => v.fixed);
  if (!all.length || all.some((f) => !f || cmp(f, version) <= 0)) return null;
  return all.sort(cmp).pop();
}

// The command that moves one package to the fixed version, for the tool whose file named it. null = we know no sure command.
export function upgradeCommand(p, version, files) {
  const names = (files || []).map(base);
  const has = (n) => names.includes(n);
  if (!/^[0-9][0-9A-Za-z.+-]*$/.test(String(version)) || !/^[@A-Za-z0-9._\/-]+$/.test(p.name)) return null;
  const direct = p.direct !== false;
  if (p.eco === 'npm') {
    if (has('pnpm-lock.yaml')) return direct ? `pnpm add ${p.name}@${version}` : `pnpm update --depth Infinity ${p.name}`;
    if (has('bun.lock') || has('bun.lockb')) return direct ? `bun add ${p.name}@${version}` : null;
    if (has('yarn.lock')) return direct ? `yarn add ${p.name}@${version}` : null;
    return direct ? `npm install ${p.name}@${version}` : `npm update ${p.name}`;
  }
  if (p.eco === 'pypi') {
    if (has('poetry.lock')) return direct ? `poetry add ${p.name}@^${version}` : `poetry update ${p.name}`;
    if (has('uv.lock')) return `uv lock --upgrade-package ${p.name}==${version}`;
    return direct && names.some((n) => /^requirements.*\.txt$/.test(n)) ? `${p.name}==${version}` : null;
  }
  if (p.eco === 'cargo') return has('cargo.lock') ? `cargo update -p ${p.name} --precise ${version}` : null;
  if (p.eco === 'go') return `go get ${p.name}@v${version}`;
  if (p.eco === 'gem') return `bundle update ${p.name} --conservative`;
  return null;
}

// Files in which Fix-it changes a Node.js or Python line (PIN_FILE in src/api/fixit.js), without workflow files, which it leaves alone.
const FIXIT_PIN = (p) => /^(\.nvmrc|\.node-version|\.python-version|package\.json|pyproject\.toml)$/.test(p) || /(^|\/)(Dockerfile|[^/]+\.dockerfile|Dockerfile\.[^/]+)$/i.test(p);

/**
 * risk: riskScore(); apis: [{ id, name, status, dateText, dropIn, code, model }]; runtimes: /scan/api/check answers;
 * vul: /scan/api/vulns answers; manifests: parsed files; locks: paths of JavaScript lock files, read or not; names: product slug -> name; github: the repository is on GitHub;
 * read: { code, packages, checked, files }; gaps: true when something could not be read or checked.
 * -> { state: 'fix' | 'clean', text, button?: 'fixit' | 'copy' | 'show', copy?, note?, ref? }
 */
export function firstFix({ risk, apis = [], runtimes = [], vul = [], manifests = [], names = {}, locks = [], github = false, read = {}, gaps = false }) {
  const line = (risk?.lines || []).find((l) => l.rule !== 'behind');
  if (!line) {
    const dep = apis.find((a) => a.status === 'deprecated');
    if (dep) return apiFix(dep, github);
    if (!read.code && !read.files) return { state: 'clean', text: 'There was nothing here to check: no code file and no dependency file.' };
    return { state: 'clean', text: `${gaps ? 'Nothing dead or dying in what we could check' : 'Nothing here is dead or dying'}. ${readText(read)}` };
  }
  if (line.rule.startsWith('api-')) {
    const a = apis.find((x) => apiName(x.name || x.id) === line.what);
    if (a) return apiFix(a, github);
  } else if (line.rule.startsWith('runtime-')) {
    const r = runtimes.find((x) => `${names[x.product] || x.product} ${x.version}` === line.what);
    if (r) {
      const ended = r.status === 'ended';
      const files = manifests.filter((m) => (m.runtimes || []).some((x) => x.product === r.product && String(x.version) === String(r.version))).map((m) => m.file);
      const can = github && ended && ['nodejs', 'python'].includes(r.product) && r.upgrade?.cycle && files.some(FIXIT_PIN);
      return { state: 'fix', text: `Fix this first: ${line.what}, ${ended ? 'past its end of life' : 'reaches its end of life'}${r.eol ? `${ended ? ',' : ' on'} ${r.eol}` : ''}.`, button: can ? 'fixit' : 'show', ref: { type: 'runtime', key: `${r.product}:${r.version}` } };
    }
  } else {
    const p = vul.find((x) => line.what === `${x.name} ${x.version}` || line.what.startsWith(`${x.name} ${x.version} (`));
    if (line.rule === 'deprecated' || !p) return { state: 'fix', text: `Fix this first: ${line.what}, ${line.rule === 'deprecated' ? 'marked deprecated by its maintainers' : line.why}.`, button: 'show', ref: { type: 'package', what: line.what } };
    const worst = p.vulns.find((v) => (line.rule === 'kev' ? v.kev : (v.severity || 'medium') === line.rule)) || p.vulns[0];
    const id = worst.kev?.cve || worst.cve || worst.id;
    const files = manifests.filter((m) => (m.packages || []).some((x) => x.eco === p.eco && x.name === p.name && String(x.version) === String(p.version)));
    const mine = files.flatMap((m) => m.packages).filter((x) => x.eco === p.eco && x.name === p.name && String(x.version) === String(p.version));
    const direct = mine.some((x) => x.direct !== false);
    const to = fixedVersion(p.vulns, p.version);
    // the lock file beside the file that names the package, or above it (a workspace), decides which tool's command it is
    const dirOf = (f) => f.slice(0, f.lastIndexOf('/') + 1);
    const near = files.slice(0, 1).flatMap((m) => [...manifests.map((x) => x.file), ...locks].filter((x) => dirOf(m.file).startsWith(dirOf(x))));
    const copy = to ? upgradeCommand({ ...p, direct }, to, near) : null;
    const more = p.vulns.length > 1 ? `, one of ${p.vulns.length} known vulnerabilities in it` : '';
    const text = line.rule === 'kev' ? `${line.what}, attackers are known to use ${id}${more}${worst.kev?.added ? `, on the exploited list since ${worst.kev.added}` : ''}` : `${line.what}, a known vulnerability of ${SEV_WORDS[worst.severity] ? `${worst.severity} severity` : 'unknown severity'} (${id})${more}`;
    const note = !copy ? null : direct ? `Fixed in ${to}.${files.length ? ` Run it where ${files[0].file} is, then your tests.` : ''}` : `Fixed in ${to}. Another package brings this one in, so scan again afterwards: if that package does not allow ${to} yet, update it first.`;
    return { state: 'fix', text: `Fix this first: ${text}.`, button: copy ? 'copy' : 'show', copy, note: copy && /^[^ ]+==[^ ]+$/.test(copy) ? `Fixed in ${to}. This line replaces the one in ${files[0].file}. Run your tests after it.` : note, ref: { type: 'vuln', key: `${p.eco}:${p.name}:${p.version}` } };
  }
  return { state: 'fix', text: `Fix this first: ${line.what}, ${line.why}.`, button: 'show', ref: null };
}

// Row 7124: the APIs that end within 30 days, soonest first, at most three; not the one "Fix this first" already names.
export function endsSoon(apis, todayIso, not = null) {
  const days = (d) => Math.round((Date.parse(d) - Date.parse(todayIso)) / 86400000);
  return apis.filter((a) => a.status === 'scheduled' && a.id !== not && /^\d{4}-\d{2}-\d{2}$/.test(a.date || '') && days(a.date) >= 0 && days(a.date) <= 30)
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3)
    .map((a) => { const n = days(a.date); return { ...a, days: n, text: `${n === 0 ? 'Ends today' : n === 1 ? 'Ends tomorrow' : `Ends in ${n} days`}: ${apiName(a.name)}, on ${a.date}.` }; });
}

function apiFix(a, github) {
  const button = github && a.dropIn && a.status !== 'deprecated' ? 'fixit' : a.code || a.model ? 'copy' : 'show';
  return { state: 'fix', text: `Fix this first: ${apiName(a.name)}, ${a.dateText}.`, button, copy: button === 'copy' ? a.code || a.model : null, note: button !== 'copy' ? null : a.code ? 'The replacement call. Its values and tests are explained in the finding below.' : 'The model id the notice names as the replacement. Run your tests before the date.', ref: { type: 'api', key: a.id } };
}

const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
export function readText({ code = 0, packages = 0, checked = packages, files = 0 }) {
  if (!files) return `We read ${n(code, 'code file', 'code files')}. There was no dependency file to check.`;
  return `We read ${n(code, 'code file', 'code files')} and ${checked < packages ? `checked ${checked} of ${n(packages, 'package', 'packages')}` : n(packages, 'package', 'packages')}.`;
}
// The folded line above the packages that are only behind. rows: how many lines the fold holds; packages: how many different ones.
export const behindText = (packages, rows) => `${n(packages, 'package is', 'packages are')} behind but still ${packages === 1 ? 'works' : 'work'}${rows > packages ? ` (named in ${rows} places)` : ''}. Show ${packages === 1 ? 'it' : 'them'}.`;
