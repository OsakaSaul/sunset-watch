// Row 6005: one 0-100 risk score per scan (public/scan/score.js), the same on the MCP tool, the CLI and the Scan page.
// No test touches the network: OSV, CISA, npm and endoflife.date answer from fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { riskScore, itemsFromAnswers, pageItems, RULES, POINTS, BEHIND_CAP, FORMULA } from '../public/scan/score.js';
import { parseManifest } from '../public/scan/manifests.js';
import { mcp } from '../src/api/mcp.js';
import { scanCheck } from '../src/api/scan-check.js';
import { scanVulns } from '../src/api/scan-vulns.js';
import { readManifests, checkJobs, cliRisk, textReport, markdownReport, sarif } from '../cli/core.js';
import { makeTestCtx } from './helpers/ctx.js';
import { REGISTRY } from '../src/generated/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');

test('the formula: 100 minus the points, never below 0, each thing once, worst vulnerability per package', () => {
  assert.deepEqual(riskScore([]), { score: 100, points: 0, lines: [] });
  const r = riskScore([
    { type: 'api', id: 'x', name: 'X', status: 'ended' },
    { type: 'api', id: 'x', name: 'X', status: 'ended' },   // the same API on another line counts once
    { type: 'runtime', product: 'nodejs', version: '16', name: 'Node.js 16', status: 'ended' },
    { type: 'package', eco: 'npm', name: 'a', version: '1.0.0', vulns: [{ severity: 'low' }, { severity: 'high' }], deprecated: true },
    { type: 'package', eco: 'npm', name: 'b', version: '1.0.0', vulns: [{ severity: 'critical' }, { severity: 'low', kev: true }] },
    { type: 'package', eco: 'npm', name: 'c', version: '1.0.0', vulns: [{ severity: null }] },
    { type: 'package', eco: 'npm', name: 'd', version: '1.0.0', behind: true, via: 'a' },
    { type: 'runtime', product: 'python', version: '3.12', status: 'supported' },   // not a finding
  ]);
  assert.deepEqual(r.lines.map((l) => `${l.rule}:${l.points}`), ['api-ended:25', 'kev:25', 'runtime-ended:20', 'high:10', 'medium:5', 'deprecated:5', 'behind:1']);
  assert.equal(r.points, 91);
  assert.equal(r.score, 9);
  assert.equal(r.lines.at(-1).what, 'd 1.0.0 (pulled in by a)');
  assert.equal(riskScore(Array.from({ length: 5 }, (_, i) => ({ type: 'api', id: `e${i}`, status: 'ended' }))).score, 0, 'never below 0');
});

test(`behind a major version: 1 point each, at most ${BEHIND_CAP} in all, the rest listed at 0`, () => {
  const r = riskScore(Array.from({ length: 14 }, (_, i) => ({ type: 'package', eco: 'npm', name: `p${String(i).padStart(2, '0')}`, version: '1.0.0', behind: true })));
  assert.equal(r.points, BEHIND_CAP);
  assert.equal(r.score, 90);
  assert.equal(r.lines.length, 14);
  assert.deepEqual(r.lines.slice(BEHIND_CAP).map((l) => l.points), [0, 0, 0, 0]);
});

test('the Scan page writes the same points as the code (the formula is on the page)', () => {
  const html = readFileSync(join(root, 'public', 'scan', 'index.html'), 'utf8');
  const rows = [...html.slice(html.indexOf('id="risk-score"')).matchAll(/<tr><td class="mono">-(\d+)<\/td><td>([^<]+)<\/td><\/tr>/g)].map((m) => [Number(m[1]), m[2]]);
  assert.deepEqual(rows, RULES.map(([, p, w]) => [p, w.charAt(0).toUpperCase() + w.slice(1)]));
  assert.ok(FORMULA.startsWith('Risk score = 100 minus these points'));
  assert.equal(POINTS.kev, 25);
});

// One SBOM through all three surfaces, with the same fake network.
const SBOM = JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.5', components: [
  { type: 'library', name: 'lodash', version: '4.17.15', purl: 'pkg:npm/lodash@4.17.15' },
  { type: 'library', name: 'request', version: '2.88.2', purl: 'pkg:npm/request@2.88.2' },
  { type: 'library', name: 'jquery', version: '1.12.4', purl: 'pkg:npm/jquery@1.12.4' },
  { type: 'framework', name: 'node', version: '16.20.2', purl: 'pkg:generic/node@16.20.2' },
] });
const ADVISORIES = {
  'GHSA-p6mc-m468-83gw': { id: 'GHSA-p6mc-m468-83gw', aliases: ['CVE-2020-8203'], summary: 'Prototype Pollution in lodash', database_specific: { severity: 'HIGH' }, affected: [{ package: { ecosystem: 'npm', name: 'lodash' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.19' }] }] }] },
  'GHSA-jpcq-cgw6-v4j6': { id: 'GHSA-jpcq-cgw6-v4j6', aliases: ['CVE-2020-11023'], summary: 'XSS in jQuery', database_specific: { severity: 'MODERATE' }, affected: [{ package: { ecosystem: 'npm', name: 'jquery' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '1.0.3' }, { fixed: '3.5.0' }] }] }] },
};
const VULNS_OF = { 'lodash@4.17.15': ['GHSA-p6mc-m468-83gw'], 'jquery@1.12.4': ['GHSA-jpcq-cgw6-v4j6'] };
const fakeFetch = async (url, init = {}) => {
  const u = String(url);
  if (u === 'https://api.osv.dev/v1/querybatch') return Response.json({ results: JSON.parse(init.body).queries.map((x) => ({ vulns: (VULNS_OF[`${x.package.name}@${x.version}`] || []).map((id) => ({ id })) })) });
  const m = /^https:\/\/api\.osv\.dev\/v1\/vulns\/(.+)$/.exec(u);
  if (m) return ADVISORIES[decodeURIComponent(m[1])] ? Response.json(ADVISORIES[decodeURIComponent(m[1])]) : new Response('{}', { status: 404 });
  if (u.includes('known_exploited_vulnerabilities.json')) return Response.json({ vulnerabilities: [{ cveID: 'CVE-2020-11023', dateAdded: '2025-01-23' }] });
  if (u === 'https://registry.npmjs.org/request/latest') return Response.json({ version: '2.88.2', deprecated: 'request has been deprecated' });
  if (u === 'https://registry.npmjs.org/lodash/latest') return Response.json({ version: '4.17.21' });
  if (u === 'https://registry.npmjs.org/jquery/latest') return Response.json({ version: '3.7.1' });
  if (u === 'https://endoflife.date/api/nodejs.json') return Response.json([{ cycle: '22', eol: '2027-04-30', latest: '22.12.0' }, { cycle: '16', eol: '2023-09-11', latest: '16.20.2' }]);
  if (u === 'https://endoflife.date/api/jquery.json') return Response.json([{ cycle: '3', eol: false, latest: '3.7.1' }, { cycle: '1', eol: true, latest: '1.12.4' }]);
  return new Response('{}', { status: 404 });
};
async function ctxFor(ip) {
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.fetch = fakeFetch;
  t.ctx.now = () => Date.parse('2026-12-20T05:00:00Z');
  return { ctx: t.ctx, ip };
}
const ORIGIN = 'https://scriptsold.com';
const req = (path, body, headers) => new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('one input, one score: MCP, the CLI and the Scan page agree, line by line', async () => {
  // MCP
  const m = await ctxFor('203.0.113.31');
  const call = req('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scan_dependencies', arguments: { file_name: 'bom.cdx.json', text: SBOM } } }, { 'cf-connecting-ip': m.ip });
  const viaMcp = (await (await mcp(m.ctx, call)).json()).result.structuredContent.risk_score;

  // CLI: /scan/api/check with vulns: true, 8 at a time, as cli/scriptsold.js sends it
  const c = await ctxFor('203.0.113.32');
  const manifests = readManifests([{ path: 'bom.cdx.json', text: SBOM }]);
  const answers = { packages: [], runtimes: [] };
  for (const job of checkJobs(manifests)) {
    const d = await (await scanCheck(c.ctx, req('/scan/api/check', { ...job, vulns: true }, { 'user-agent': 'scriptsold-cli/0.1.3 (+https://scriptsold.com/scan/)', 'cf-connecting-ip': c.ip }))).json();
    answers.packages.push(...d.packages);
    answers.runtimes.push(...d.runtimes);
  }
  const viaCli = cliRisk([], manifests, answers);

  // Scan page: /scan/api/check without vulns, then /scan/api/vulns for the exact versions, merged by pageItems()
  const p = await ctxFor('203.0.113.33');
  const parsed = parseManifest('bom.cdx.json', SBOM);
  const dep = await (await scanCheck(p.ctx, req('/scan/api/check', { packages: parsed.packages.map((x) => ({ eco: x.eco, name: x.name, version: x.version, exact: x.exact })), runtimes: parsed.runtimes.map((r) => ({ product: r.product, version: r.version })) }, { origin: ORIGIN, 'cf-connecting-ip': p.ip }))).json();
  const vul = await (await scanVulns(p.ctx, req('/scan/api/vulns', { packages: parsed.packages.filter((x) => x.exact).map((x) => ({ eco: x.eco, name: x.name, version: x.version })) }, { origin: ORIGIN, 'cf-connecting-ip': p.ip }))).json();
  const viaPage = riskScore(pageItems({ dep, vul: vul.packages, manifests: [{ file: 'bom.cdx.json', ...parsed }] }));

  const rules = (r) => r.fix_first ? r.fix_first.map((l) => `${l.rule}:${l.points}`) : r.lines.map((l) => `${l.rule}:${l.points}`);
  // jquery 1.12.4 on the CISA list (25), Node.js 16 and jQuery 1 ended (20 each), lodash high (10), request deprecated (5),
  // jquery a major behind (1): 81 points.
  assert.deepEqual(rules(viaPage), ['kev:25', 'runtime-ended:20', 'runtime-ended:20', 'high:10', 'deprecated:5', 'behind:1']);
  assert.equal(viaPage.score, 19);
  assert.equal(viaMcp.score, 19);
  assert.equal(viaCli.score, 19);
  assert.deepEqual(rules(viaMcp), rules(viaPage));
  assert.deepEqual(rules(viaCli), rules(viaPage));

  // The CLI prints it in text (score and the top 3), JSON-ready, Markdown and the SARIF run's properties.
  const text = textReport([], { failing: new Set(), todayIso: '2026-12-20', scanned: { code: 0, manifests: 1 }, risk: viaCli });
  assert.match(text, /Risk score 19\/100 \(100 = nothing to fix; 81 points found\)/);
  assert.match(text, /Fix first \(3 of 6, most points first\):\n {2}1\. -25 {2}jquery 1\.12\.4: a package version with a vulnerability attackers are known to use/);
  assert.match(markdownReport([], { failing: new Set(), todayIso: '2026-12-20', scanned: { code: 0, manifests: 1 }, risk: viaCli }), /\*\*Risk score 19\/100/);
  const s = sarif([], { failing: new Set(), todayIso: '2026-12-20', risk: viaCli });
  assert.equal(s.runs[0].properties.riskScore, 19);
  assert.equal(s.runs[0].properties.fixFirst[0].points, 25);
});

test('itemsFromAnswers: an error or a clean package is no item; transitive packages say who pulls them in', () => {
  const items = itemsFromAnswers({ packages: [{ eco: 'npm', name: 'ok', version: '1.0.0', latest: '1.0.0' }, { eco: 'npm', name: 'x', version: '1', error: 'not on npm' }, { eco: 'npm', name: 'uuid', version: '3.4.0', deprecated: { message: 'm' }, pulled_in_by: 'request' }], runtimes: [] });
  assert.deepEqual(items.map((i) => `${i.name}:${i.via}`), ['uuid:request']);
});
