// Row 6226 part 2: tested fix recipes. Which finding gets which recipe, "worked on N of M" only from the recorded runs,
// the generated module in step with recipes/recipes.mjs, and the packs and Fix-it pull requests quoting them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RECIPES as SOURCE } from '../recipes/recipes.mjs';
import { generatedModule } from '../scripts/recipe-proof.mjs';
import { RECIPES, RECIPE_RESULTS, recipesFor, recipeFor, provenLine, recipeSteps, recipePrLines, cmpVersion } from '../src/lib/fix-recipes.js';
import { companyReport } from '../src/lib/company-report.js';
import { planRuntimeUpgrade, upgradePrText } from '../src/lib/fixit-upgrade.js';

const RESULTS = JSON.parse(readFileSync(new URL('../data/fix-recipe-results.json', import.meta.url), 'utf8'));

test('fix recipes: 25 recipes, each complete (before, after, what breaks, how to test, how long, links) and with a fixture', () => {
  assert.equal(SOURCE.length, 25);
  assert.equal(new Set(SOURCE.map((r) => r.id)).size, 25, 'ids are unique');
  for (const r of SOURCE) {
    for (const k of ['id', 'title', 'before', 'after', 'how_to_test', 'time']) assert.ok(String(r[k] || '').length > 3, `${r.id}: ${k}`);
    assert.ok(r.breaks.length >= 1, `${r.id}: breaks`);
    assert.ok(r.links.length >= 1 && r.links.every((l) => /^https:\/\//.test(l)), `${r.id}: links`);
    assert.ok(r.fixtures.length >= 1, `${r.id}: at least one fixture`);
    for (const f of r.fixtures) assert.ok(['browser', 'node', 'python', 'php', 'standin'].includes(f.kind) && f.after && (f.before || f.beforeExpected === 'legacy'), `${r.id}: fixture shape`);
  }
});

test('fix recipes: the generated module matches recipes/recipes.mjs and the recorded run (run node scripts/recipe-proof.mjs)', () => {
  const now = readFileSync(new URL('../src/generated/fix-recipes.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(now, generatedModule(SOURCE, RESULTS));
  assert.equal(RECIPES.length, 25);
  assert.ok(RECIPES.every((r) => !('fixtures' in r)), 'no fixture code in the Worker bundle');
});

test('fix recipes: every recipe was tried, and the counts are the recorded ones', () => {
  for (const r of SOURCE) {
    const rec = RESULTS.recipes[r.id];
    assert.ok(rec, `${r.id} has a record`);
    assert.equal(rec.tried, rec.projects.length);
    assert.equal(rec.passed, rec.projects.filter((p) => p.result === 'passed').length);
    assert.equal(rec.failed, rec.projects.filter((p) => p.result === 'failed').length);
    for (const p of rec.projects) if (p.result === 'passed') assert.ok(p.after.ok && (p.legacy || !p.before.ok), `${r.id}: a pass means after passed and before showed the problem`);
  }
});

test('provenLine: from the records only; no record, no line', () => {
  const x = RECIPE_RESULTS.recipes['jquery-1-to-3'];
  assert.equal(provenLine('jquery-1-to-3'), `Worked on ${x.passed} of ${x.tried} test project${x.tried === 1 ? '' : 's'}, checked ${RECIPE_RESULTS.checked_at.slice(0, 10)}.`);
  assert.match(provenLine('openai-davinci-to-chat'), /local stand-in in the provider's documented format/);
  assert.equal(provenLine('no-such-recipe'), '');
});

test('recipesFor: findings get the recipe for their version only', () => {
  const ids = (f) => recipesFor(f).map((r) => r.id);
  assert.deepEqual(ids({ library: 'jQuery', version: '1.12.4' }), ['jquery-1-to-3']);
  assert.deepEqual(ids({ library: 'jQuery', version: '2.2.4' }), ['jquery-2-to-3']);
  assert.deepEqual(ids({ library: 'jQuery', version: '3.6.0' }), []);
  assert.deepEqual(ids({ library: 'Bootstrap', version: '3.3.7' }), ['bootstrap-3-to-5']);
  assert.deepEqual(ids({ library: 'Bootstrap', version: '4.6.0' }), ['bootstrap-4-to-5']);
  assert.deepEqual(ids({ library: 'Bootstrap', version: '5.3.3' }), []);
  assert.deepEqual(ids({ library: 'jQuery UI', version: '1.12.1' }), ['jquery-ui-1-12-to-1-13']);
  assert.deepEqual(ids({ library: 'Moment.js', version: '2.29.4' }), []);
  assert.deepEqual(ids({ library: 'PHP', version: '7.4.33' }), ['php-7-4-to-8']);
  assert.deepEqual(ids({ tool: 'ua' }), ['universal-analytics-to-ga4']);
  assert.deepEqual(ids({ tool: 'stripe', evidence: 'js.stripe.com' }), [], 'Stripe.js v3 is not old Stripe');
  assert.deepEqual(ids({ tool: 'stripe', evidence: 'js.stripe.com/v2/' }), ['stripe-charges-to-paymentintents']);
  assert.deepEqual(ids({ api: 'anthropic-claude-2-1' }), ['anthropic-claude-2-to-messages']);
  assert.deepEqual(ids({ api: 'facebook-graph-api-v20-and-older' }), ['facebook-graph-version-bump']);
  assert.deepEqual(ids({ runtime: 'python', version: '3.8', target: '3.11' }), ['python-collections-abc']);
  assert.equal(ids({ runtime: 'python', version: '3.8', target: '3.14' }).length, 4);
  assert.deepEqual(ids({ runtime: 'nodejs', version: '18', target: '20' }), ['node-16-18-to-22-import-assertions']);
  assert.equal(cmpVersion('4.17.20', '4.17.21'), -1);
  assert.equal(cmpVersion('v3.10', '3.9'), 1);
});

test('packs: a library with a recipe gets its steps, links and the recorded result', () => {
  const audit = { neglect: [], tools: [{ id: 'ua', name: 'Universal Analytics (old Google Analytics)', cat: 'analytics', evidence: 'google-analytics.com/ga.js', flags: [{ text: 'Universal Analytics stopped processing data on 2023-07-01. This code collects nothing.', date: '2023-07-01', url: 'https://support.google.com/analytics/answer/11583528' }], alternatives: [] }],
    libraries: [{ kind: 'library', text: 'jQuery 1.12.4 is past its end of life.', date: '', url: 'https://endoflife.date/jquery', sign: true, status: 'ended', item: 'jQuery', version: '1.12.4', fix: '3.7.1' }, { kind: 'library', text: 'PHP 7.4.33 is past its end of life.', date: '2022-11-28', url: 'https://endoflife.date/php', sign: true, status: 'ended', item: 'PHP', version: '7.4.33', fix: '' }], unread: [], checks: [] };
  const m = companyReport({ domain: 'example.test', name: 'Example', checked_at: '2026-12-22T00:00:00Z', audit });
  const jq = m.critical.find((c) => c.id === 'lib:jQuery');
  assert.equal(jq.recipe, 'jquery-1-to-3');
  assert.ok(jq.steps.some((s) => s.startsWith('Before: ')) && jq.steps.some((s) => s.startsWith('How long: ')));
  assert.ok(jq.steps.some((s) => s.includes(provenLine('jquery-1-to-3'))));
  assert.ok(jq.links.includes('https://github.com/jquery/jquery-migrate'));
  const php = m.critical.find((c) => c.id === 'lib:PHP');
  assert.equal(php.recipe, 'php-7-4-to-8');
  assert.match(php.steps[0], /^Find which servers run PHP 7\.4\.33/, 'server software keeps the server first step');
  const ua = m.critical.find((c) => c.kind === 'tool');
  assert.equal(ua.recipe, 'universal-analytics-to-ga4');
});

test('Fix-it: the pull request quotes the recipe that fits the upgrade, with its recorded result', () => {
  const plan = planRuntimeUpgrade([{ path: '.python-version', text: '3.8\n' }], [], { product: 'python', version: '3.8', status: 'ended', eol: '2024-10-07', source: 'https://endoflife.date/python', target: '3.12', targetEol: '2028-10-31' });
  const { body } = upgradePrText(plan, { todayIso: '2026-12-22' });
  assert.match(body, /## Tested recipe/);
  assert.match(body, /Python 3\.8 to 3\.12\+: distutils is gone/);
  assert.match(body, /Python 3\.10\+: collections\.Mapping to collections\.abc/);
  assert.ok(!/asyncio\.get_event_loop/.test(body), 'the 3.14 recipe is not quoted for a move to 3.12');
  assert.match(body, /Worked on 1 of 1 test project/);
  assert.deepEqual(recipePrLines([]), []);
  assert.equal(recipeSteps(recipeFor({ tool: 'ua' })).length, 6);
});
