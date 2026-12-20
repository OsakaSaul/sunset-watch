// Row 6001: known vulnerabilities (OSV) joined to CISA KEV on the three surfaces that lacked them: the MCP
// scan_dependencies tool, the scriptsold CLI (through /scan/api/check with vulns: true) and the site scan.
// No test touches the network: OSV, CISA, the package registries and endoflife.date answer from fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mcp } from '../src/api/mcp.js';
import { scanCheck } from '../src/api/scan-check.js';
import { judgeItem, summariseOsv, markKev } from '../src/api/site-scan.js';
import { isExactVersion, vulnsFor } from '../src/api/scan-vulns.js';
import { dependencyFindings, failsBuild, sortFindings, textReport } from '../cli/core.js';
import { main, parseArgs } from '../cli/scriptsold.js';
import { makeTestCtx } from './helpers/ctx.js';
import { REGISTRY } from '../src/generated/registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const ASSETS = {
  fetch: async (r) => {
    let p = new URL(r.url).pathname;
    if (p.endsWith('/')) p += 'index.html';
    const f = join(root, 'public', p);
    return existsSync(f) ? new Response(readFileSync(f)) : new Response('no', { status: 404 });
  },
};

// OSV advisories as OSV serves them (trimmed): ids, aliases, severity words and fixed versions.
const ADVISORIES = {
  'GHSA-jfh8-c2jp-5v3q': { id: 'GHSA-jfh8-c2jp-5v3q', aliases: ['CVE-2021-44228'], summary: 'Remote code injection in Log4j', published: '2021-12-10T00:00:00Z', database_specific: { severity: 'CRITICAL' }, affected: [{ package: { ecosystem: 'Maven', name: 'org.apache.logging.log4j:log4j-core' }, ranges: [{ events: [{ introduced: '2.0-beta9' }, { fixed: '2.15.0' }] }] }] },
  'GHSA-p6mc-m468-83gw': { id: 'GHSA-p6mc-m468-83gw', aliases: ['CVE-2020-8203'], summary: 'Prototype Pollution in lodash', published: '2020-07-15T00:00:00Z', database_specific: { severity: 'HIGH' }, affected: [{ package: { ecosystem: 'npm', name: 'lodash' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '4.17.19' }] }] }] },
  'GHSA-35jh-r3h4-6jhm': { id: 'GHSA-35jh-r3h4-6jhm', aliases: ['CVE-2021-23337'], summary: 'Command Injection in lodash', published: '2021-02-15T00:00:00Z', database_specific: { severity: 'HIGH' }, affected: [{ package: { ecosystem: 'npm', name: 'lodash' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '4.17.21' }] }] }] },
  'GHSA-jpcq-cgw6-v4j6': { id: 'GHSA-jpcq-cgw6-v4j6', aliases: ['CVE-2020-11023'], summary: 'Potential XSS vulnerability in jQuery', published: '2020-04-29T00:00:00Z', database_specific: { severity: 'MODERATE' }, affected: [{ package: { ecosystem: 'npm', name: 'jquery' }, ranges: [{ events: [{ introduced: '1.0.3' }, { fixed: '3.5.0' }] }] }] },
};
const VULNS_OF = { 'org.apache.logging.log4j:log4j-core@2.14.1': ['GHSA-jfh8-c2jp-5v3q'], 'lodash@4.17.15': ['GHSA-p6mc-m468-83gw', 'GHSA-35jh-r3h4-6jhm'], 'jquery@1.12.4': ['GHSA-jpcq-cgw6-v4j6'] };
const KEV = { vulnerabilities: [{ cveID: 'CVE-2021-44228', dateAdded: '2021-12-10' }, { cveID: 'CVE-2020-11023', dateAdded: '2025-01-23' }] };

function fakeFetch(calls) {
  return async (url, init = {}) => {
    const u = String(url);
    calls.push(u);
    if (u === 'https://api.osv.dev/v1/querybatch') {
      const q = JSON.parse(init.body).queries;
      return Response.json({ results: q.map((x) => ({ vulns: (VULNS_OF[`${x.package.name}@${x.version}`] || []).map((id) => ({ id })) })) });
    }
    if (u === 'https://api.osv.dev/v1/query') {
      const q = JSON.parse(init.body);
      return Response.json({ vulns: (VULNS_OF[`${q.package.name}@${q.version}`] || []).map((id) => ADVISORIES[id]) });
    }
    const m = /^https:\/\/api\.osv\.dev\/v1\/vulns\/(.+)$/.exec(u);
    if (m) return ADVISORIES[decodeURIComponent(m[1])] ? Response.json(ADVISORIES[decodeURIComponent(m[1])]) : new Response('{}', { status: 404 });
    if (u.includes('known_exploited_vulnerabilities.json')) return Response.json(KEV);
    if (u === 'https://registry.npmjs.org/request/latest') return Response.json({ version: '2.88.2', deprecated: 'request has been deprecated' });
    if (/registry\.npmjs\.org\/(lodash|jquery)\/latest$/.test(u)) return Response.json({ version: u.includes('lodash') ? '4.17.21' : '3.7.1' });
    if (u === 'https://endoflife.date/api/nodejs.json') return Response.json([{ cycle: '22', eol: '2027-04-30', latest: '22.12.0' }, { cycle: '16', eol: '2023-09-11', latest: '16.20.2' }]);
    if (u === 'https://endoflife.date/api/jquery.json') return Response.json([{ cycle: '3', eol: false, latest: '3.7.1' }, { cycle: '1', eol: true, latest: '1.12.4' }]);
    return new Response('{}', { status: 404 });
  };
}

async function setup(now = '2026-12-20T05:00:00Z') {
  const t = await makeTestCtx({ registry: REGISTRY });
  t.ctx.env.ASSETS = ASSETS;
  t.calls = [];
  t.ctx.fetch = fakeFetch(t.calls);
  t.ctx.now = () => Date.parse(now);
  return t;
}

test('isExactVersion: exact releases only', () => {
  for (const v of ['2.14.1', '4.17.15', '1.0', 'v3.5.0', '1.2.3-beta.1']) assert.ok(isExactVersion(v), v);
  for (const v of ['^4.17.15', '>=2', '~1.2', '*', '', '1.x']) assert.ok(!isExactVersion(v), v);
});

test('MCP scan_dependencies on the parity SBOM: log4j-core shows CVE-2021-44228 marked KEV, first, and is not "ok"', async () => {
  const { ctx } = await setup();
  const text = readFileSync(join(root, 'docs', 'parity-inputs', 'c-sbom.cdx.json'), 'utf8');
  const req = new Request('https://scriptsold.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.20' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scan_dependencies', arguments: { file_name: 'bom.cdx.json', text } } }) });
  const out = (await (await mcp(ctx, req)).json()).result.structuredContent;
  const l4 = out.packages_flagged.find((p) => /log4j-core/.test(p.name));
  assert.ok(l4, 'log4j-core is flagged');
  assert.ok(out.packages_flagged.slice(0, 2).every((p) => p.kev), 'the KEV packages (log4j-core, jquery) come first');
  assert.equal(l4.kev, true);
  assert.deepEqual(l4.vulns[0].kev, { cve: 'CVE-2021-44228', added: '2021-12-10' });
  assert.equal(l4.vulns[0].cve, 'CVE-2021-44228');
  assert.equal(l4.vulns[0].fixed, '2.15.0');
  assert.equal(l4.vulns[0].severity, 'critical');
  const lo = out.packages_flagged.find((p) => p.name === 'lodash');
  assert.deepEqual(lo.vulns.map((v) => v.cve).sort(), ['CVE-2020-8203', 'CVE-2021-23337']);
  assert.ok(!out.packages_ok.some((p) => /log4j|lodash/.test(p)), 'a package with vulns is never ok');
  assert.equal(out.vulnerabilities.checked > 0, true);
  assert.equal(out.vulnerabilities.kev_loaded, true);
});

test('the shared lookup keeps to its detail budget and says so', async () => {
  const { ctx, calls } = await setup();
  const r = await vulnsFor(ctx, [{ eco: 'npm', name: 'lodash', version: '4.17.15' }], { maxDetails: 1 });
  assert.equal(calls.filter((u) => /\/v1\/vulns\//.test(u)).length, 1);
  assert.equal(r.details_capped, true);
  assert.equal(r.packages[0].vulns.length, 2);
});

test('/scan/api/check with vulns: true (the CLI) adds vulns to exact versions; without it nothing changes', async () => {
  const { ctx, calls } = await setup();
  const body = { packages: [{ eco: 'npm', name: 'lodash', version: '4.17.15', exact: true }, { eco: 'npm', name: 'jquery', version: '1.x' }], runtimes: [] };
  const post = (b) => new Request('https://scriptsold.com/scan/api/check', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'scriptsold-cli/0.1.3 (+https://scriptsold.com/scan/)', 'cf-connecting-ip': '203.0.113.21' }, body: JSON.stringify(b) });
  const plain = await (await scanCheck(ctx, post(body))).json();
  assert.equal(plain.packages[0].vulns, undefined);
  assert.ok(!calls.some((u) => u.includes('osv.dev')), 'no vulnerability lookup unless asked');
  const withV = await (await scanCheck(ctx, post({ ...body, vulns: true }))).json();
  assert.equal(withV.packages[0].vulns.length, 2);
  assert.equal(withV.packages[1].vulns, undefined, 'a range is not an exact version');
  assert.equal(withV.vulns_checked, 1);
});

test('CLI findings: lodash 4.17.15 is Vulnerable with its CVEs and fix; KEV fails by default, other vulns at deprecated', () => {
  const manifests = [{ file: 'package-lock.json', text: '{\n  "lodash": "4.17.15",\n  "log4j": "2.14.1"\n}', packages: [{ eco: 'npm', name: 'lodash', version: '4.17.15' }, { eco: 'maven', name: 'log4j', version: '2.14.1' }], runtimes: [] }];
  const answers = { checked_on: '2026-12-20', packages: [
    { eco: 'npm', name: 'lodash', version: '4.17.15', vulns: [{ id: 'GHSA-p6mc-m468-83gw', cve: 'CVE-2020-8203', fixed: '4.17.19', kev: null, url: 'https://osv.dev/vulnerability/GHSA-p6mc-m468-83gw' }, { id: 'GHSA-35jh-r3h4-6jhm', cve: 'CVE-2021-23337', fixed: '4.17.21', kev: null, url: 'https://osv.dev/vulnerability/GHSA-35jh-r3h4-6jhm' }] },
    { eco: 'maven', name: 'log4j', version: '2.14.1', vulns: [{ id: 'GHSA-jfh8-c2jp-5v3q', cve: 'CVE-2021-44228', fixed: '2.15.0', kev: { cve: 'CVE-2021-44228', added: '2021-12-10' }, url: 'https://osv.dev/vulnerability/GHSA-jfh8-c2jp-5v3q' }] },
  ] };
  const f = sortFindings(dependencyFindings(manifests, answers));
  assert.equal(f[0].name, 'log4j', 'KEV first');
  const lo = f.find((x) => x.name === 'lodash');
  assert.equal(lo.status, 'vulnerable');
  assert.deepEqual(lo.ids, ['CVE-2020-8203', 'CVE-2021-23337']);
  assert.equal(lo.fixed, '4.17.21');
  assert.equal(lo.line, 2);
  for (const level of ['kev', 'ended', 'scheduled', 'deprecated']) assert.equal(failsBuild(f[0], level, 90, '2026-12-20'), true, level);
  assert.equal(failsBuild(lo, 'scheduled', 90, '2026-12-20'), false);
  assert.equal(failsBuild(lo, 'deprecated', 90, '2026-12-20'), true);
  assert.equal(failsBuild({ status: 'ended' }, 'kev', 90, '2026-12-20'), false);
  const txt = textReport(f, { failing: new Set([f[0]]), todayIso: '2026-12-20', scanned: { code: 0, manifests: 1 } });
  assert.match(txt, /FAIL {2}Vulnerable {2}log4j 2\.14\.1 \(1 known vulnerability, 1 exploited \(CISA KEV\), fixed in 2\.15\.0\)/);
  assert.match(txt, /CVE-2020-8203, CVE-2021-23337/);
  assert.match(txt, /fix: upgrade to 4\.17\.21 or later/);
  assert.equal(parseArgs(['scan', '--fail-on', 'kev']).failOn, 'kev');
  assert.throws(() => parseArgs(['scan', '--fail-on', 'nope']), /kev, ended, scheduled or deprecated/);
});

test('CLI on the parity b-deps folder lists lodash 4.17.15 CVEs and exits 1 (server answers through the real handler)', async () => {
  const { ctx } = await setup();
  const dir = mkdtempSync(join(tmpdir(), 'r6001-'));
  cpSync(join(root, 'docs', 'parity-inputs', 'b-deps'), dir, { recursive: true });
  const realFetch = globalThis.fetch;
  let sentVulnsFlag = false;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/scan/registry.json')) return new Response(readFileSync(join(root, 'public', 'registry.json')));
    if (u.endsWith('/scan/api/check')) {
      sentVulnsFlag = sentVulnsFlag || JSON.parse(init.body).vulns === true;
      return scanCheck(ctx, new Request(u, { method: 'POST', headers: { ...init.headers, 'cf-connecting-ip': '203.0.113.22' }, body: init.body }));
    }
    return new Response('{}', { status: 404 });
  };
  const out = [];
  try {
    const code = await main(['scan', dir], (s) => out.push(s));
    assert.equal(code, 1);
  } finally { globalThis.fetch = realFetch; }
  const text = out.join('\n');
  assert.ok(sentVulnsFlag);
  assert.match(text, /Vulnerable {2}lodash 4\.17\.15 \(2 known vulnerabilities, fixed in 4\.17\.21\) {2}package-lock\.json:\d+/);
  assert.match(text, /CVE-2020-8203, CVE-2021-23337/);
});

test('site scan: jQuery 1.12.4 shows CVE-2020-11023 marked KEV, once per scan for the KEV list', async () => {
  const { ctx, calls } = await setup();
  const cache = {};
  const out = await judgeItem(ctx, { name: 'jQuery', version: '1.12.4', npm: 'jquery', eol: 'jquery', evidence: ['jquery-1.12.4.min.js'] }, '2026-12-20', cache);
  assert.equal(out.status, 'ended');
  assert.deepEqual(out.vulns.kev, [{ cve: 'CVE-2020-11023', added: '2025-01-23' }]);
  assert.equal(out.vulns.ids[0], 'CVE-2020-11023');
  assert.equal(out.vulns.all, undefined, 'the full id list is not stored');
  await judgeItem(ctx, { name: 'jQuery', version: '1.12.4', npm: 'jquery', eol: 'jquery', evidence: [] }, '2026-12-20', cache);
  assert.equal(calls.filter((u) => u.includes('known_exploited')).length, 1);
  // the pure parts
  const s = markKev(summariseOsv([ADVISORIES['GHSA-jpcq-cgw6-v4j6']], 'jquery', '1.12.4'), new Map([['CVE-2020-11023', '2025-01-23']]));
  assert.deepEqual(s, { count: 1, ids: ['CVE-2020-11023'], fixVersion: '3.5.0', kev: [{ cve: 'CVE-2020-11023', added: '2025-01-23' }] });
});
