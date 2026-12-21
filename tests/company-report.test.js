// Row 6197: the company exit-plan report (the $19 pack and the free ritekit.com sample).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { companyReport, reportBlocks, riskScore, ANDROID_POLICY } from '../src/lib/company-report.js';
import { buildExitPack } from '../src/lib/exit-pack.js';

const sample = JSON.parse(readFileSync(new URL('../data/exit-plan-company-sample.json', import.meta.url), 'utf8'));
const model = () => companyReport({ domain: sample.domain, name: sample.name, heading: `The company sample: ${sample.domain}`, checked_at: sample.checked_at, doom: sample.doom, graveyard: sample.graveyard, audit: sample.audit });

test('row 6197: the sample is ritekit.com, with every check listed, found or clear', () => {
  assert.equal(sample.domain, 'ritekit.com');
  const m = model();
  assert.equal(m.heading, 'The company sample: ritekit.com');
  assert.ok(m.checked.length >= 18, 'business checks and every site detector');
  for (const what of ['Mobile apps (App Store, Google Play)', 'Job board (Greenhouse, Lever, Ashby, Workable)', 'Browser extensions (Chrome, Firefox)', 'Discord community', 'API version', 'Security certificate']) assert.ok(m.checked.some((x) => x.what === what), what);
  assert.ok(m.checked.some((x) => !x.found), 'clear results are shown too');
});

test('row 6197: top risks are ranked with why and evidence; critical items have a deadline and a fix; every tool has a why', () => {
  const m = model();
  assert.ok(m.risks.length >= 1 && m.risks.length <= 5);
  for (const r of m.risks) { assert.ok(r.why.length > 20); assert.match(r.url, /^https:\/\//); assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/); }
  for (let i = 1; i < m.risks.length; i += 1) assert.ok(m.allRisks.indexOf(m.risks[i - 1]) < m.allRisks.indexOf(m.risks[i]));
  assert.ok(m.critical.length >= 3);
  for (const c of m.critical) { assert.ok(c.deadline); assert.ok(c.fix); assert.match(c.effort, /^[SML]$/); assert.ok(c.owner); assert.ok(c.steps.length >= 2); }
  assert.ok(m.critical.some((c) => c.title.startsWith('jQuery')));
  const android = m.critical.find((c) => c.links.includes(ANDROID_POLICY));
  assert.ok(android, 'an Android app years out of date is critical, with Google Play\'s policy linked');
  for (const t of m.tools) { assert.ok(t.why.length > 20, t.tool); assert.ok(['Replace', 'Upgrade', 'Review'].includes(t.verdict)); }
  const headway = m.tools.find((t) => t.tool === 'Headway');
  assert.equal(headway.verdict, 'Upgrade');
  // row 6198: ritekit.com runs Crisp (through its tag manager), so GetFoxChat is recommended and its changelog replaces
  // Headway: GetFoxChat alone, never FoxPlug or Beamer beside it.
  assert.deepEqual(headway.switchTo.map((a) => a.name), ['GetFoxChat']);
  assert.deepEqual(m.tools.find((t) => t.tool === 'Crisp').switchTo.map((a) => a.name), ['GetFoxChat']);
  assert.ok(m.sources.length >= 10);
  assert.ok(m.timeline.some((x) => x.kind === 'end'));
});

test('row 6197: the score is explained and bounded', () => {
  assert.equal(riskScore({ doom: { tier: 'healthy' }, critical: [], neglect: [], tools: [] }), 0);
  assert.equal(riskScore({ doom: { tier: 'at_risk' }, critical: Array(10).fill({}), neglect: Array(30).fill({ sign: true, kind: 'updates' }), tools: Array(5).fill({ flags: [1] }) }), 100);
  assert.equal(riskScore({ doom: { tier: 'watch' }, critical: [{}, {}], neglect: [], tools: [] }), 33);
});

test('row 6197: the PDF opens on the company heading, then the three sections in order', async () => {
  const pack = await buildExitPack({ kind: 'vendor', name: 'ritekit.com (sample)', target: 'ritekit.com' }, { checked_at: sample.checked_at, items: sample.items }, { generatedAt: sample.checked_at, audit: sample.audit, doom: sample.doom, graveyard: sample.graveyard, domain: 'ritekit.com', companyName: sample.name, heading: 'The company sample: ritekit.com' });
  const pdf = new TextDecoder('latin1').decode(pack.files.find((f) => f.name === 'exit-plan.pdf').data);
  const order = ['(The company sample:)', '(Executive summary)', '(1. Top risks)', '(2. Critical items)', '(3. Tools to upgrade)', '(4. Exit plan for each critical item)', '(5. Also checked)', '(Appendix A: evidence and sources)', '(Appendix B: integrity)'].map((s) => pdf.indexOf(s));
  for (const [i, at] of order.entries()) assert.ok(at > 0, `section ${i} present`);
  for (let i = 1; i < order.length; i += 1) assert.ok(order[i] > order[i - 1], `section ${i} in order`);
  assert.doesNotMatch(pdf, /claudia/i, 'the company sample never shows the repository sample');
  assert.match(pdf, /\/Subtype \/Link .*\/URI \(https:\/\/endoflife\.date\//, 'evidence links are clickable');
  assert.match(pdf, /\/Count \d+/);
  const json = JSON.parse(pack.files.find((f) => f.name === 'register.json').data);
  assert.ok(json.critical_items.length >= 3);
  assert.equal(typeof json.risk_score, 'number');
  assert.ok(json.also_checked.length >= 18);
});

test('row 6197: a paid pack uses the same report, headed Exit plan: <company>', async () => {
  const blocks = reportBlocks(companyReport({ domain: 'acme.com', name: 'Acme', heading: 'Exit plan: Acme', checked_at: '2026-12-21T00:00:00Z', doom: { tier: 'watch', label: 'Watch', n: 1, findings: [{ text: 'Status page shows 10 incidents.', url: 'https://status.acme.com', date: '2026-12-17' }], checked: [] }, audit: { neglect: [], tools: [], libraries: [], checks: [] } }));
  assert.equal(blocks[0].type, 'darkcover');
  assert.equal(blocks[0].heading, 'Exit plan: Acme');
  assert.ok(blocks.some((b) => b.type === 'table'));
});
