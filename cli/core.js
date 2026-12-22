// Scriptsold CLI and GitHub Action, the part with no file or network access (row 5906).
// Findings from: dead and dying API calls in code (the Scan page's detector, run here on the files), and dependency
// files (the Scan page's parser) whose package names and versions the CLI sends to scriptsold.com/scan/api/check.
import { detect, modelRegistry, MODEL_ONLY_FILE, PLAIN_CONFIG_FILE } from '../public/scan/engine/detect.js';
import { kindOf, parseManifest, transitiveNote } from '../public/scan/manifests.js';
import { riskScore, itemsFromAnswers, viaMap, scoreText, lineText, FORMULA } from '../public/scan/score.js';
import { reasonText } from '../public/scan/forecast.js';   // row 6067

export const VERSION = '0.1.8';   // row 6067: scriptsold forecast
export const SITE = 'https://scriptsold.com';
export const CODE_EXT = /\.(m?[jt]sx?|cjs|cts|mts|py|ipynb|sh|bash|zsh|rb|php|go|java|kt|kts|cs|swift|rs|scala|ex|exs|pl|r|lua|dart|vue|svelte|astro|html?|ya?ml|tf|ini|cfg|conf|toml|properties)$/i;
export const SKIP_DIR = /(^|\/)(node_modules|vendor|bower_components|third_party|site-packages|__pycache__|\.git|\.next|\.nuxt|dist|build|out|coverage|target|Pods|DerivedData|\.wrangler|\.venv|venv)(\/|$)/i;
export const SKIP_FILE = /(\.min\.(js|css)|\.map|\.lock|-lock\.json|\.snap|\.svg|\.d\.ts)$/i;
export const MAX_FILE_BYTES = 1024 * 1024;
export const IGNORE_FILES = ['.scriptsoldignore', '.deadapiguardignore'];
const PRODUCT_NAMES = { nodejs: 'Node.js', python: 'Python', ruby: 'Ruby', php: 'PHP', go: 'Go', 'eclipse-temurin': 'Java (Temurin)', django: 'Django', rails: 'Rails', laravel: 'Laravel', react: 'React', angularjs: 'AngularJS', nextjs: 'Next.js' };

// .scriptsoldignore (or .deadapiguardignore): one path pattern per line, like .gitignore.
export function makeIgnore(text = '') {
  const rules = String(text).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((pat) => {
    const anywhere = !pat.replace(/\/$/, '').replace(/^\//, '').includes('/') && !pat.startsWith('/');
    const body = pat.replace(/^\//, '').replace(/\/$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
    return new RegExp(`^${anywhere ? '(?:.*/)?' : ''}${body}(?:/.*)?$`);
  });
  return (path) => rules.some((r) => r.test(String(path).replace(/\\/g, '/')));
}

// Which files to read: code (for API calls) and dependency files. path is relative, with /.
export function fileRole(path) {
  const p = String(path).replace(/\\/g, '/');
  if (SKIP_DIR.test(p)) return null;
  if (kindOf(p, '')) return 'manifest';
  if (SKIP_FILE.test(p)) return null;
  if (MODEL_ONLY_FILE.test(p)) return 'config';   // row 6228: read for AI model ids only (see apiFindings)
  return CODE_EXT.test(p) ? 'code' : null;
}

// The first line that holds one of the needles (in order), else 1.
const lineOf = (text, ...needles) => {
  const lines = String(text).split(/\r?\n/);
  for (const n of needles) { const i = lines.findIndex((l) => l.includes(n)); if (i >= 0) return i + 1; }
  return 1;
};
// Where a resolved package sits in a lockfile (row 6002): its own entry, before any line that merely names it.
const lockNeedles = (p) => (p.direct === undefined ? [] : [`node_modules/${p.name}": {`, `    ${p.name} (${p.version}`, `"name": "${p.name}",`, `name = "${p.name}"`]);
const daysUntil = (iso, todayIso) => Math.round((Date.parse(iso) - Date.parse(todayIso)) / 86400000);

// Where a finding sends the reader on scriptsold.com: the repository's own scan page when it is public on GitHub,
// else the Scan page.
export function moreLink(repo) {
  // Row 6032: a GitLab project (gitlab.com/<group>/<project>) opens the Scan page with that address filled in.
  if (repo && /^gitlab\.com\/[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/.test(repo)) return `${SITE}/scan/?repo=${encodeURIComponent(repo)}`;
  // Row 6046: the same for bitbucket.org/<ws>/<repo> and dev.azure.com/<org>/<project>/_git/<repo>
  if (repo && (/^bitbucket\.org\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || /^dev\.azure\.com\/[A-Za-z0-9-]+\/[^/\s]+\/_git\/[^/\s]+$/.test(repo))) return `${SITE}/scan/?repo=${encodeURIComponent(repo)}`;
  return repo && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? `${SITE}/repo/${repo}` : `${SITE}/scan/`;
}

// files: [{ path, text }] (code files, and JSON files: config, n8n workflows, package.json) -> API findings.
// Row 6228: a JSON file is matched against the AI model retirements only (MODEL_ONLY_FILE).
export function apiFindings(files, registry, { repo } = {}) {
  const out = [];
  for (const f of files) {
    let hits = [];
    try { hits = detect(f.text, MODEL_ONLY_FILE.test(f.path) ? modelRegistry(registry) : registry, { plain: PLAIN_CONFIG_FILE.test(f.path) }); } catch { hits = []; }
    const seen = new Set();
    for (const h of hits) {
      const api = registry.apis.find((a) => a.id === h.apiId);
      if (!api) continue;
      const line = h.line === null || h.line === undefined ? 1 : Number(h.line) + 1;
      const key = `${api.id}:${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        kind: 'api', id: api.id, name: api.name, status: api.status, date: api.date || null, file: f.path, line,
        what: h.finding || `${api.name}`, notice: api.source?.url || null, noticeRead: api.source?.read_on || null,
        summary: api.summary || '', more: moreLink(repo), evidence: (h.evidence || []).slice(0, 3),
      });
    }
  }
  return out;
}

// files: [{ path, text }] (dependency files) -> { manifests: [{ file, text, kind, packages, runtimes }] }
export function readManifests(files) {
  const out = [];
  for (const f of files) {
    try {
      const m = parseManifest(f.path.split('/').pop(), f.text);
      if (m && (m.packages?.length || m.runtimes?.length)) out.push({ file: f.path, text: f.text, ...m });
    } catch { /* a file we cannot read is skipped */ }
  }
  return out;
}

// What goes to the server: names and versions only (no file names, no code).
export function checkJobs(manifests, chunk = 8, max = 400) {
  const pk = [];
  const rt = [];
  const seenP = new Set();
  const seenR = new Set();
  for (const m of manifests) {
    for (const p of m.packages || []) { const k = `${p.eco}:${p.name}@${p.version}`; if (!seenP.has(k) && pk.length < max) { seenP.add(k); pk.push({ eco: p.eco, name: p.name, version: String(p.version || ''), exact: Boolean(p.exact) }); } }
    for (const r of m.runtimes || []) { const k = `${r.product}@${r.version}`; if (!seenR.has(k)) { seenR.add(k); rt.push({ product: r.product, version: String(r.version) }); } }
  }
  const jobs = [];
  for (let i = 0; i < Math.max(pk.length, rt.length); i += chunk) jobs.push({ packages: pk.slice(i, i + chunk), runtimes: rt.slice(i, i + chunk) });
  return jobs;
}

// Row 6004: what to move to, only as the server's answer names it (endoflife.date's next line; the maintainer's or the
// reviewed table's package replacement). null = no named replacement.
export function runtimeReplacement(name, next, url) {
  if (!next) return null;
  return { text: `${name} ${next.cycle}${next.lts ? ' (LTS)' : ''}${next.latest ? `, latest ${next.latest}` : ''}, ${next.eol ? `supported until ${next.eol}` : 'no end date set yet'}`, source: url || null };
}
export function packageReplacement(name, s, fallbackSource) {
  if (!s) return null;
  if (s.from === 'reviewed table' || s.from === 'maintainer') return { text: s.said, source: s.source || fallbackSource || null };
  if (s.names && s.names.length) return { text: `${s.names.join(' or ')} (named in the maintainer's deprecation message)`, source: fallbackSource || null };
  if (s.upgrade) return { text: `as the maintainer says: "${s.said}"`, source: fallbackSource || null };
  return null;
}
const replacementLine = (f) => (f.replacement ? `${f.replacement.text}${f.replacement.source ? `  (${f.replacement.source})` : ''}` : (f.kind === 'runtime' || f.kind === 'package') ? `no named replacement; options: ${f.more}` : f.more);

// The server's answers -> findings, each placed in the file (and line) it came from.
export function dependencyFindings(manifests, answers, { repo } = {}) {
  const out = [];
  const pk = new Map((answers.packages || []).map((p) => [`${p.eco}:${p.name}@${p.version}`, p]));
  const rt = new Map((answers.runtimes || []).map((r) => [`${r.product}@${r.version}`, r]));
  for (const m of manifests) {
    for (const r of m.runtimes || []) {
      const a = rt.get(`${r.product}@${r.version}`);
      if (!a || !['ended', 'scheduled'].includes(a.status)) continue;
      const name = PRODUCT_NAMES[r.product] || r.product;
      out.push({ kind: 'runtime', id: `${r.product}-${r.version}`, name: `${name} ${r.version}`, status: a.status, date: a.eol || null, file: m.file, line: lineOf(m.text, String(r.version)), what: `${name} ${r.version}`, notice: a.url || null, noticeRead: answers.checked_on || null, summary: a.status === 'ended' ? `${name} ${r.version} is past its end of life${a.eol ? ` (${a.eol})` : ''}.` : `${name} ${r.version} reaches its end of life on ${a.eol}.`, more: moreLink(repo), latest: a.latest || null, replacement: runtimeReplacement(name, a.next, a.url) });
    }
    for (const p of m.packages || []) {
      const a = pk.get(`${p.eco}:${p.name}@${String(p.version || '')}`);
      if (!a || !a.deprecated) continue;
      const via = transitiveNote(p);
      out.push({ kind: 'package', id: `${p.eco}:${p.name}`, name: p.name, status: 'deprecated', date: null, file: m.file, line: lineOf(m.text, ...lockNeedles(p), `"${p.name}"`, p.name), what: `${p.name} ${p.version || ''}`.trim(), notice: a.deprecated.source || a.url || null, noticeRead: answers.checked_on || null, summary: `Deprecated: ${String(a.deprecated.message || '').slice(0, 200)}${via ? ` ${via}` : ''}`, ...(p.direct === false ? { transitive: true, via: p.via || null } : {}), more: moreLink(repo), replacement: packageReplacement(p.name, a.deprecated.successor, a.deprecated.source || a.url) });
    }
    // Row 6001: known vulnerabilities (OSV.dev) of this exact version; the ones CISA lists as exploited (KEV) first.
    for (const p of m.packages || []) {
      const a = pk.get(`${p.eco}:${p.name}@${String(p.version || '')}`);
      if (!a || !Array.isArray(a.vulns) || !a.vulns.length) continue;
      const kev = a.vulns.filter((v) => v.kev).map((v) => v.kev);
      const ids = [...new Set([...kev.map((k) => k.cve), ...a.vulns.filter((v) => !v.kev).map((v) => v.cve || v.id)])];
      const fixes = a.vulns.map((v) => v.fixed).filter(Boolean).sort((x, y) => y.localeCompare(x, undefined, { numeric: true }));
      const first = a.vulns.find((v) => v.kev) || a.vulns[0];
      out.push({ kind: 'vuln', id: `${p.eco}:${p.name}@${p.version}`, name: p.name, status: 'vulnerable', date: null, file: m.file, line: lineOf(m.text, ...lockNeedles(p), `"${p.name}"`, p.name), what: `${p.name} ${p.version}`, notice: first.url || null, noticeRead: answers.checked_on || null, count: a.vulns.length, kev, ids, fixed: fixes[0] || null, summary: `${a.vulns.length} known vulnerabilit${a.vulns.length === 1 ? 'y' : 'ies'} in ${p.name} ${p.version}${kev.length ? `, ${kev.map((k) => `${k.cve} on CISA's Known Exploited Vulnerabilities list since ${k.added}`).join('; ')}` : ''}${fixes[0] ? `. Fixed in ${fixes[0]}` : ''}: ${ids.slice(0, 6).join(', ')}.${transitiveNote(p) ? ` ${transitiveNote(p)}` : ''}`, ...(p.direct === false ? { transitive: true, via: p.via || null } : {}), more: moreLink(repo) });
    }
  }
  return out;
}

const RANK = { ended: 1, scheduled: 2, vulnerable: 3, deprecated: 4, moved: 5 };
// Exploited (KEV) vulnerabilities come first of all.
const rankOf = (f) => (f.status === 'vulnerable' && f.kev?.length ? 0 : RANK[f.status] || 9);
export const sortFindings = (list) => [...list].sort((a, b) => rankOf(a) - rankOf(b) || String(a.file).localeCompare(String(b.file)) || a.line - b.line);

// Does a finding fail the build? failOn: kev | ended | scheduled | deprecated. A "scheduled" one fails only within `days`.
// A vulnerability on CISA's KEV list fails at every level; kev fails on nothing else. Other vulnerabilities fail at deprecated.
export const FAIL_ON = ['kev', 'ended', 'scheduled', 'deprecated'];
export function failsBuild(f, failOn, days, todayIso) {
  if (f.status === 'vulnerable' && f.kev?.length) return true;
  if (failOn === 'kev') return false;
  if (f.status === 'vulnerable') return failOn === 'deprecated';
  if (f.status === 'ended') return true;
  if (failOn === 'ended') return false;
  if (f.status === 'scheduled') return !f.date || daysUntil(f.date, todayIso) <= days;
  if (failOn === 'scheduled') return false;
  return f.status === 'deprecated' || f.status === 'moved';
}

export const WORD = { ended: 'Ended', scheduled: 'Scheduled', deprecated: 'Deprecated', moved: 'Moved', vulnerable: 'Vulnerable' };
export const when = (f, todayIso) => (f.status === 'vulnerable' ? `${f.count} known vulnerabilit${f.count === 1 ? 'y' : 'ies'}${f.kev?.length ? `, ${f.kev.length} exploited (CISA KEV)` : ''}${f.fixed ? `, fixed in ${f.fixed}` : ''}` : f.status === 'ended' ? (f.date ? `ended ${f.date}` : 'ended') : f.status === 'scheduled' ? `ends ${f.date}${f.date ? ` (in ${daysUntil(f.date, todayIso)} days)` : ''}` : f.status === 'moved' ? 'moved' : 'deprecated');

// Row 6005: the 0-100 risk score (public/scan/score.js, the same function as MCP and the Scan page). APIs come from the
// code findings; runtimes and packages from the server's answers (behind-major packages count 1 point, though not listed).
export function cliRisk(findings, manifests, answers) {
  const apis = findings.filter((f) => f.kind === 'api').map((f) => ({ type: 'api', id: f.id, name: f.name, status: f.status }));
  const r = riskScore([...apis, ...itemsFromAnswers(answers || {}, { names: PRODUCT_NAMES, via: viaMap(manifests) })]);
  return { score: r.score, points: r.points, fix_first: r.lines.slice(0, 10), ...(r.lines.length > 10 ? { more_lines: r.lines.length - 10 } : {}), formula: FORMULA, lines: r.lines };
}
export function riskJson(risk) { const { lines, ...rest } = risk; return rest; }

function riskText(risk, top = 3) {
  if (!risk) return [];
  const out = [scoreText(risk)];
  if (risk.lines.length) out.push(`Fix first (${Math.min(top, risk.lines.length)} of ${risk.lines.length}, most points first):`, ...risk.lines.slice(0, top).map((l, i) => `  ${i + 1}. ${lineText(l)}`));
  out.push(`How the score is worked out: ${SITE}/scan/#risk-score`);
  return out;
}

export function textReport(findings, { failing, todayIso, scanned, risk = null }) {
  const lines = [`scriptsold ${VERSION}: ${scanned.code} code files and ${scanned.manifests} dependency files read on ${todayIso}.`];
  if (!findings.length) { lines.push('No dead or dying APIs, ended runtimes, deprecated packages or known vulnerabilities found.', ...riskText(risk)); return lines.join('\n'); }
  for (const f of findings) {
    lines.push(`${failing.has(f) ? 'FAIL' : 'warn'}  ${WORD[f.status] || f.status}  ${f.what} (${when(f, todayIso)})  ${f.file}:${f.line}`);
    if (f.status === 'vulnerable') {
      lines.push(`      ${f.ids.slice(0, 8).join(', ')}${f.ids.length > 8 ? ` and ${f.ids.length - 8} more` : ''}${f.kev?.length ? `  (exploited: ${f.kev.map((k) => `${k.cve}, CISA KEV since ${k.added}`).join('; ')})` : ''}`);
      if (f.notice) lines.push(`      source: ${f.notice}`);
      lines.push(`      fix: ${f.fixed ? `upgrade to ${f.fixed} or later` : 'no fixed version published'}`);
      continue;
    }
    if (f.notice) lines.push(`      source: ${f.notice}`);
    lines.push(`      replacement: ${replacementLine(f)}`);
  }
  lines.push(`${findings.length} finding${findings.length === 1 ? '' : 's'}, ${failing.size} failing the build.`, ...riskText(risk));
  return lines.join('\n');
}

// Markdown for the job summary and the PR comment. fileLink(file, line) -> URL or null.
export const COMMENT_MARK = '<!-- scriptsold-scan -->';
export function markdownReport(findings, { failing, todayIso, scanned, fileLink = () => null, failOn, days, risk = null }) {
  const out = [COMMENT_MARK, '### Scriptsold scan', ''];
  if (risk) {
    out.push(`**${scoreText(risk)}**`, '');
    if (risk.lines.length) { out.push('Fix first:', ''); risk.lines.slice(0, 5).forEach((l, i) => out.push(`${i + 1}. ${lineText(l)}`)); out.push(''); }
  }
  if (!findings.length) {
    out.push(`No dead or dying APIs, ended runtimes or deprecated packages in ${scanned.code} code files and ${scanned.manifests} dependency files (${todayIso}).`);
    return out.join('\n');
  }
  out.push(`${findings.length} finding${findings.length === 1 ? '' : 's'}, **${failing.size} failing the build** (fails on: ${failOn === 'kev' ? 'exploited vulnerabilities (CISA KEV)' : failOn === 'ended' ? 'ended, exploited vulnerabilities' : `ended, ending within ${days} days, exploited vulnerabilities${failOn === 'deprecated' ? ', other vulnerabilities, deprecated or moved' : ''}`}). Read on ${todayIso}.`, '');
  out.push('| | What | When | Where | Source | Replacement |', '|---|---|---|---|---|---|');
  const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  for (const f of findings.slice(0, 50)) {
    const where = fileLink(f.file, f.line) ? `[${cell(f.file)}:${f.line}](${fileLink(f.file, f.line)})` : `\`${cell(f.file)}:${f.line}\``;
    const src = f.notice ? `[notice${f.noticeRead ? `, read ${f.noticeRead}` : ''}](${f.notice})` : '';
    out.push(`| ${failing.has(f) ? 'FAIL' : 'warn'} | ${WORD[f.status] || f.status}: ${cell(f.what)} | ${cell(when(f, todayIso))} | ${where} | ${src} | ${f.replacement ? `${cell(f.replacement.text)}${f.replacement.source ? ` ([source](${f.replacement.source}))` : ''}` : (f.kind === 'runtime' || f.kind === 'package') ? `no named replacement; [options](${f.more})` : `[options](${f.more})`} |`);
  }
  if (findings.length > 50) out.push('', `And ${findings.length - 50} more: see the job log or code scanning.`);
  out.push('', `<sub>scriptsold ${VERSION}. Code is read on the runner; only package names and versions are sent to scriptsold.com for the end-of-life and vulnerability checks.</sub>`);
  return out.join('\n');
}

// SARIF 2.1.0 for GitHub code scanning: one rule per API or runtime or package, one result per place.
export function sarif(findings, { failing, todayIso, risk = null }) {
  const rules = new Map();
  for (const f of findings) {
    const id = `scriptsold/${f.kind}/${f.id}`;
    if (!rules.has(id)) {
      rules.set(id, {
        id, name: f.name.replace(/[^A-Za-z0-9]+/g, '') || f.kind,
        shortDescription: { text: `${WORD[f.status] || f.status}: ${f.name}` },
        fullDescription: { text: f.summary || `${f.name} is ${f.status}.` },
        helpUri: f.notice || f.more,
        help: { text: `${f.summary}\nSource: ${f.notice || 'none'}\nReplacement options: ${f.more}`, markdown: `${f.summary}\n\nSource: ${f.notice ? `[vendor notice](${f.notice})` : 'none'}\n\nReplacement options: [scriptsold.com](${f.more})` },
        properties: { tags: f.kind === 'vuln' ? ['security', 'vulnerability', ...(f.kev?.length ? ['cisa-kev'] : [])] : ['dead-api', f.kind], precision: 'high' },
      });
    }
  }
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'Scriptsold', version: VERSION, informationUri: `${SITE}/scan/`, rules: [...rules.values()] } },
      ...(risk ? { properties: { riskScore: risk.score, riskPoints: risk.points, fixFirst: risk.fix_first.map((l) => ({ points: l.points, what: l.what, rule: l.rule })), riskFormula: risk.formula } } : {}),
      results: findings.map((f) => ({
        ruleId: `scriptsold/${f.kind}/${f.id}`,
        level: failing.has(f) ? 'error' : 'warning',
        message: { text: `${WORD[f.status] || f.status}: ${f.what} (${when(f, todayIso)}). Replacement: ${replacementLine(f)}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: f.file }, region: { startLine: Math.max(1, f.line) } } }],
        partialFingerprints: { scriptsold: `${f.kind}/${f.id}/${f.file}` },
      })),
    }],
  };
}

// Row 6067: `scriptsold forecast` as text. f: forecastFiles() (public/scan/forecast-run.js).
const pctText = (x) => `${Math.round(x * 100)}%`;
export function forecastText(f, { safeMax = 10 } = {}) {
  const out = [`${f.model}, as of ${f.today}. Chance something here stops working or stops being supported: ${pctText(f.project.m6)} in 6 months, ${pctText(f.project.m12)} in 12, ${pctText(f.project.m24)} in 24.`];
  const lane = (title, list, max = Infinity) => {
    out.push('', `${title} (${list.length})`);
    if (!list.length) out.push('  nothing');
    for (const i of list.slice(0, max)) {
      out.push(`  ${i.name}${i.version ? ` ${i.version}` : ''}  ${pctText(i.m6)} / ${pctText(i.m12)} / ${pctText(i.m24)}${i.breaks_on ? `  breaks ${i.breaks_on}` : ''}`);
      for (const r of i.reasons) out.push(`    ${reasonText(r)}${r.url ? ` ${r.url}` : ''}`);
      if (i.fix) out.push(`    fix: ${i.fix}`);
    }
    if (list.length > max) out.push(`  and ${list.length - max} more`);
  };
  lane('DIES FOR SURE', f.lanes.sure);
  lane('LIKELY', f.lanes.likely);
  lane('SAFE FOR NOW', f.lanes.safe, safeMax);
  const r = f.read || {};
  out.push('', `${f.quiet} more with no sign. Read: ${r.files || 0} dependency files, ${r.code_files || 0} code files, ${r.packages || 0} packages, ${r.runtimes || 0} runtimes, ${r.apis || 0} listed APIs.${r.not_checked ? ` ${r.not_checked} packages not looked up.` : ''}${r.failed ? ` ${r.failed} could not be checked this time.` : ''}`);
  out.push('Chances for 6 / 12 / 24 months. How it works: https://scriptsold.com/prescience#method', 'The API must flow.');
  return out.join('\n');
}
