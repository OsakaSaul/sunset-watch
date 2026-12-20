// Row 5950: upgrade estimates are rules and counts only, with their reasons shown; "unknown" where no data is held.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateApi, estimateRuntime, estimatePackage, estimateItem, projectTotal, estimateLine, sitesOf, BANDS } from '../public/scan/estimate.js';
import { withEstimates } from '../src/lib/project-estimate.js';
import { callSites } from '../src/lib/project-check.js';
import { projectPdf } from '../src/lib/project-export.js';
import { summary, renderSharePage } from '../src/api/projects.js';
import { EFFORT } from '../src/generated/effort.js';
import { effortTable } from '../scripts/build-site.mjs';
import { readFileSync } from 'node:fs';

const TODAY = '2026-12-19';
const small = { name: 'FoxAPIs: Enrich person', effort: 'small change', effort_why: 'it also needs name', missing: [] };
const rewrite = { name: 'Other', effort: 'rewrite', effort_why: 'different shape', missing: [] };

test('API: band from the replacement on record, then call sites, then missing fields', () => {
  assert.equal(estimateApi({ status: 'ended', sites: { files: 1, lines: 1 }, options: [small] }, TODAY).band, 'under 1 h');
  assert.equal(estimateApi({ status: 'ended', sites: { files: 1, lines: 1 }, options: [rewrite] }, TODAY).band, '1-4 h');
  assert.equal(estimateApi({ status: 'ended', sites: { files: 1, lines: 1 }, options: [] }, TODAY).band, '1-4 h');
  assert.equal(estimateApi({ status: 'ended', sites: { files: 2, lines: 3 }, options: [small] }, TODAY).band, '1-4 h');
  assert.equal(estimateApi({ status: 'ended', sites: { files: 5, lines: 12 }, options: [small] }, TODAY).band, '1-2 days');
  const withGap = estimateApi({ status: 'ended', sites: { files: 1, lines: 1 }, options: [{ ...small, missing: [{ field: 'city' }, 'country'] }] }, TODAY);
  assert.equal(withGap.band, '1-4 h');
  assert.match(withGap.breaking[0], /2 fields the old API returned have no equivalent: city, country/);
  assert.equal(estimateApi({ status: 'ended', sites: { files: 9, lines: 40 }, options: [rewrite] }, TODAY).band, 'more');   // capped at "more"
  // No replacement on record: breaking changes are unknown, never invented.
  assert.equal(estimateApi({ status: 'ended', options: [] }, TODAY).breaking, null);
  assert.match(estimateApi({ status: 'ended', options: [] }, TODAY).reasons.join(' '), /call sites not counted/);
});

test('API: "upgrade now" when it has stopped, "plan it" while it still works', () => {
  const dead = estimateApi({ status: 'ended', date: '2025-07-04', options: [small] }, TODAY);
  assert.equal(dead.oldButWorking, false);
  assert.match(dead.note, /Upgrade now/);
  const later = estimateApi({ status: 'scheduled', date: '2027-03-01', options: [small] }, TODAY);
  assert.equal(later.oldButWorking, true);
  assert.match(later.note, /Still answers today; it ends 2027-03-01/);
  // A scheduled date already passed counts as stopped.
  assert.equal(estimateApi({ status: 'scheduled', date: '2026-12-01', options: [small] }, TODAY).oldButWorking, false);
});

test('runtime: release-line distance; breaking changes from the release notes (row 6041), unknown without them', () => {
  assert.equal(estimateRuntime({ product: 'nodejs', version: '22', latestCycle: '22', status: 'scheduled', eol: '2027-04-30' }, TODAY).band, 'under 1 h');
  assert.equal(estimateRuntime({ product: 'nodejs', version: '23', latestCycle: '24', status: 'ended', eol: '2025-06-01' }, TODAY).band, '1-4 h');
  const n16 = estimateRuntime({ product: 'nodejs', version: '16', latestCycle: '25', status: 'ended', eol: '2023-09-11' }, TODAY);
  assert.equal(n16.band, 'more');
  // Row 6041: the removals on record in the lines crossed, each with its release notes link.
  assert.equal(n16.breaking.length, 2);
  assert.match(n16.breaking[0], /md4.*since 17: https:\/\/nodejs\.org\/en\/blog\/release\/v17\.0\.0/);
  assert.ok(n16.links.includes('https://nodejs.org/en/blog/release/v25.0.0'));
  assert.equal(n16.verdict, 'Upgrade now');
  assert.equal(n16.size, 'large');
  assert.match(n16.reasons[0], /9 major release lines behind \(16 to 25\)/);
  const py = estimateRuntime({ product: 'python', version: '3.8', latestCycle: '3.15', status: 'ended' }, TODAY);   // same major: minor lines
  assert.equal(py.band, '1-2 days');
  assert.match(py.reasons[0], /7 minor release lines behind \(3\.8 to 3\.15\)/);
  assert.equal(estimateRuntime({ product: 'python', version: '3.13', latestCycle: '3.15', status: 'scheduled' }, TODAY).band, 'under 1 h');
  assert.match(estimateRuntime({ product: 'python', version: '3.15', latestCycle: '3.15', status: 'scheduled' }, TODAY).reasons[0], /already on the newest/);
  assert.match(estimateRuntime({ product: 'ubuntu', version: 'focal', latestCycle: 'noble', status: 'ended' }, TODAY).reasons[0], /not numbered/);
  assert.equal(estimateRuntime({ product: 'ubuntu', version: 'focal', latestCycle: 'noble', status: 'ended' }, TODAY).breaking, null);
  assert.match(estimateLine(estimateRuntime({ product: 'ruby', version: '2.7', latestCycle: '3.4', status: 'ended' }, TODAY)), /Breaking changes: unknown \(no release notes on record\)/);
});

test('package: deprecated 1-4 h, behind under 1 h or 1-4 h by distance; always old but working', () => {
  assert.equal(estimatePackage({ status: 'deprecated', version: '2.88.2', replacement: 'got' }).band, '1-4 h');
  assert.equal(estimatePackage({ status: 'behind', version: '4.1.0', latest: '5.0.1' }).band, 'under 1 h');
  assert.equal(estimatePackage({ status: 'behind', version: '2.0.0', latest: '5.0.1' }).band, '1-4 h');
  assert.equal(estimatePackage({ status: 'behind', version: '1', latest: '2' }).oldButWorking, true);
  const zero = estimatePackage({ status: 'behind', version: '0.0.18', latest: '0.1.0.post2' });
  assert.match(zero.reasons[0], /^1 minor version behind \(0\.0\.18 to 0\.1\.0\.post2\)$/);
  assert.equal(estimatePackage({ status: 'behind', version: '0.2.0', latest: '0.7.1' }).band, '1-4 h');
});

test('project total: hour ranges add up and say what must move now', () => {
  const e1 = estimateApi({ status: 'ended', date: '2025-07-04', sites: { files: 1, lines: 1 }, options: [small] }, TODAY);   // 0-1 h, now
  const e2 = estimatePackage({ status: 'deprecated', version: '1.0.0' });   // 1-4 h, can wait
  const t = projectTotal([e1, e2, null]);
  assert.deepEqual([t.lo, t.hi, t.now, t.wait], [1, 5, 1, 1]);
  assert.match(t.text, /^Estimated work in all: 1 h to 5 h for 2 findings \(a day is 8 hours\)\. Upgrade now: 1 item, under 1 h \(already stopped or past end of life\)\. Can wait: 1 item, 1 h to 4 h, old but working\.$/);
  const onlyOld = projectTotal([estimateRuntime({ product: 'nodejs', version: '22', latestCycle: '24', status: 'scheduled', eol: '2027-04-30' }, TODAY)]);
  assert.match(onlyOld.text, /Nothing here has stopped working, so upgrading now is optional: 1 item, 1 day to 2 days, old but working; plan it before 2027-04-30\./);
  assert.match(projectTotal([estimateRuntime({ product: 'x', version: '1', latestCycle: '9', status: 'ended' }, TODAY)]).text, /2 days or more/);
  assert.equal(projectTotal([]), null);
  assert.equal(BANDS.length, 4);
});

test('call sites: distinct files and lines', () => {
  assert.deepEqual(sitesOf([{ path: 'a.js', line: 1 }, { path: 'a.js', line: 1 }, { path: 'b.js', line: 4 }]), { files: 2, lines: 2 });
  const m = callSites([{ id: 'proxycurl', file: 'a.js', line: 2 }, { id: 'proxycurl', file: 'a.js', line: 9 }, { id: 'proxycurl', file: 'b.js', line: 2 }, { id: 'x', file: 'c.py', line: 1 }]);
  assert.deepEqual(m.get('proxycurl'), { files: 2, lines: 3 });
  assert.deepEqual(m.get('x'), { files: 1, lines: 1 });
});

test('stored project items get estimates; the effort table matches the built replacement table', () => {
  const table = JSON.parse(readFileSync(new URL('../public/scan/replacements.json', import.meta.url), 'utf8'));
  assert.deepEqual(EFFORT, effortTable(table));
  const items = [
    { key: 'api:proxycurl', kind: 'api', name: 'Proxycurl API', status: 'ended', date: '2025-07-04', sites: { files: 1, lines: 2 } },
    { key: 'rt:nodejs@16', kind: 'runtime', name: 'nodejs', version: '16', status: 'ended', date: '2023-09-11', note: 'Release line 16; newest is 25.' },
    { key: 'pkg:npm:request@2.88.2', kind: 'package', name: 'request', version: '2.88.2', status: 'deprecated', fix: 'use got' },
    { key: 'pkg:npm:left-pad@1.3.0', kind: 'package', name: 'left-pad', version: '1.3.0', status: 'ok' },
  ];
  const { items: out, total } = withEstimates(items, '2026-12-19T03:00:00.000Z');
  assert.equal(out[0].estimate.bandId, '1-4h');   // FoxAPIs small change, +1 for the fields it cannot fill
  assert.equal(out[1].estimate.band, 'more');
  assert.match(out[2].estimate.reasons[0], /names got instead/);
  assert.equal(out[3].estimate, undefined);
  assert.equal(total.now, 2);
  assert.equal(estimateItem({ kind: 'library', status: 'ended' }, { apis: EFFORT }, TODAY), null);
});

test('projects page data, share page and PDF carry the estimates', () => {
  const result = { checked_at: '2026-12-19T03:00:00.000Z', notes: [], items: [
    { key: 'api:proxycurl', kind: 'api', name: 'Proxycurl API', status: 'ended', date: '2025-07-04', note: 'Shut down.', url: 'https://nubela.co/blog/goodbye-proxycurl/', where: 'src/a.js:2', sites: { files: 1, lines: 1 } },
  ] };
  const p = { id: 1, kind: 'repo', name: 'demo', target: 'octo/demo', result_json: JSON.stringify(result), checked_at: result.checked_at, watched: 0 };
  const s = summary(p);
  assert.match(s.estimate_total.text, /^Estimated work in all: 1 h to 4 h for 1 finding \(a day is 8 hours\)\. Upgrade now: 1 item/);
  assert.match(s.estimate_rules, /nothing guessed/);
  assert.ok(s.items[0].estimate);
  const html = renderSharePage(p, 'x'.repeat(43));
  const text = typeof html === 'string' ? html : '';
  if (text) { assert.match(text, /Estimated work in all/); assert.match(text, /<abbr title="How the estimate is made/); }
  const pdf = Buffer.from(projectPdf(p, result)).toString('latin1');
  assert.match(pdf, /Estimated work in all/);
  assert.match(pdf, /Upgrade now\. Estimated/);   // row 6041: the verdict leads the line (the PDF wraps it)
});
