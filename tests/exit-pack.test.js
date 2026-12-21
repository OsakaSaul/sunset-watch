// Row 6137: the exit-plan evidence pack and scriptsold.com/exit-plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildExitPack, verifyPack, suggestCriticality, registerCsv, registerRows } from '../src/lib/exit-pack.js';
import { exportResponse } from '../src/api/projects.js';
import { exitPlanAssets, sampleInput, sampleZip, DIR } from '../scripts/exit-plan-page.mjs';

const result = {
  checked_at: '2026-12-21T02:00:00.000Z',
  items: [
    { key: 'api:proxycurl', kind: 'api', name: 'Proxycurl API', version: '', status: 'ended', date: '2025-07-04', note: 'Shut down.', url: 'https://example.org/notice', where: 'src/a.js:3' },
    { key: 'pkg:npm:request@2.88.0', kind: 'package', eco: 'npm', name: 'request', version: '2.88.0', status: 'deprecated', date: '2026-12-21', note: 'deprecated', url: 'https://www.npmjs.com/package/request', fix: '' },
    { key: 'rt:nodejs@18', kind: 'runtime', name: 'nodejs', version: '18', status: 'scheduled', date: '2027-04-30', note: '', url: 'https://endoflife.date/nodejs', fix: 'move to nodejs 24' },
    { key: 'pkg:npm:=cmd@1.0.0', kind: 'package', eco: 'npm', name: '=cmd', version: '1.0.0', status: 'ok', date: '', note: '', url: '' },
  ],
};
const project = { name: 'demo', kind: 'repo', target: 'octo/demo' };
const opts = { generatedAt: '2026-12-21T03:00:00.000Z', apiOptions: { proxycurl: [{ name: 'FoxAPIs: Enrich person', url: 'https://foxapis.com/docs/' }] }, packageReplacements: { 'npm:request': { names: ['node-fetch'], source: 'https://github.com/request/request/issues/3142' } } };

test('exit pack: register, criticality, replacements only from a source, exit plans for the critical ones', async () => {
  const pack = await buildExitPack(project, result, opts);
  assert.deepEqual(pack.files.map((f) => f.name), ['register.csv', 'register.json', 'exit-plan.pdf', 'README.txt', 'manifest.json']);
  const byName = Object.fromEntries(pack.rows.map((r) => [r.item, r]));
  assert.equal(byName['Proxycurl API'].suggested_criticality, 'high');
  assert.equal(byName.request.suggested_criticality, 'medium');
  assert.equal(byName.nodejs.suggested_criticality, 'high');
  assert.equal(byName.nodejs.days_left, 130);
  assert.deepEqual(byName.request.replacements.map((x) => x.name), ['node-fetch']);
  assert.deepEqual(byName['Proxycurl API'].replacements.map((x) => x.name), ['FoxAPIs: Enrich person']);
  assert.deepEqual(byName['=cmd'].replacements, []);
  assert.deepEqual(pack.plans.map((p) => p.item).sort(), ['Proxycurl API', 'nodejs']);
  for (const p of pack.plans) assert.equal(p.owner, '');   // left for the team, never filled in by us
  const json = JSON.parse(pack.files[1].data);
  assert.match(json.disclaimer, /not a statement that you comply/);
  assert.equal(String.fromCharCode(...pack.files[2].data.slice(0, 5)), '%PDF-');
  assert.equal(pack.zip[0], 0x50); assert.equal(pack.zip[1], 0x4b);
});

test('exit pack: the manifest verifies, and any change to a file, the time or the order is caught', async () => {
  const pack = await buildExitPack(project, result, opts);
  const files = pack.files.filter((f) => f.name !== 'manifest.json');
  assert.deepEqual(await verifyPack(files, pack.manifest), { ok: true, problems: [] });
  const changed = files.map((f) => (f.name === 'register.csv' ? { ...f, data: `${f.data} ` } : f));
  const v1 = await verifyPack(changed, pack.manifest);
  assert.equal(v1.ok, false);
  assert.ok(v1.problems.includes('register.csv was changed'));
  const v2 = await verifyPack(files, { ...pack.manifest, generated_at: '2026-12-22T00:00:00.000Z' });
  assert.equal(v2.ok, false);
  const v3 = await verifyPack([...files].reverse(), pack.manifest);
  assert.equal(v3.ok, false);
  // same input, same time: the same bytes (the sample on the page is rebuilt on every build)
  const again = await buildExitPack(project, result, opts);
  assert.equal(again.pack_hash, pack.pack_hash);
  // a later pack can name this one, and then its chain differs
  const next = await buildExitPack(project, result, { ...opts, previousPack: pack.pack_hash });
  assert.notEqual(next.pack_hash, pack.pack_hash);
  assert.equal(next.manifest.previous_pack, pack.pack_hash);
});

test('exit pack: the CSV cannot carry a spreadsheet formula, and day counts stay numbers', () => {
  const rows = registerRows(result, opts);
  const csv = registerCsv(rows, { generated_at: opts.generatedAt, checked_at: result.checked_at });
  assert.match(csv, /,'=cmd,/);
  assert.doesNotMatch(csv, /,'-?\d+,/);
  assert.equal(suggestCriticality({ kind: 'package', status: 'unknown' }).level, 'low');
});

test('exit pack: a project download is one zip, named after the project, with the pack hash', async () => {
  const res = await exportResponse({ name: 'demo', kind: 'repo', target: 'octo/demo', result_json: JSON.stringify(result) }, 'exit-pack.zip');
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.match(res.headers.get('content-disposition'), /scriptsold-demo-exit-pack\.zip/);
  assert.match(res.headers.get('x-pack-hash'), /^[0-9a-f]{64}$/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('exit-plan page: evidence to support, never "compliant"; every link has a tooltip; the sample files exist; served by the Worker', () => {
  const html = exitPlanAssets()[`${DIR}.html`];
  const text = html.replace(/<[^>]+>/g, ' ');
  assert.match(text, /Evidence to support/);
  assert.doesNotMatch(text, /\b(compliant|guarantee|certified)\b/i);
  for (const tag of html.match(/<(a|button|input|img)\b[^>]*>/g)) assert.match(tag, /\btitle="[^"]+"/, tag);
  assert.doesNotMatch(html, /<script>|<style|\sstyle="|\son[a-z]+="/);
  const s = sampleInput();
  for (const f of [sampleZip(s), `${DIR}/sample/exit-plan.pdf`, `${DIR}/sample/register.csv`, `${DIR}/sample/manifest.json`]) {
    assert.ok(existsSync(`public/${f}`), f);
    assert.ok(html.includes(`/${f}`), f);
  }
  assert.match(readFileSync('wrangler.toml', 'utf8'), /"scriptsold\.com\/exit-plan\*"/);
  assert.match(readFileSync('public/projects/projects.js', 'utf8'), /'exit-pack\.zip', 'Exit-plan pack'/);
});

test('exit-plan sample: the published manifest matches the published files', async () => {
  const m = JSON.parse(readFileSync(`public/${DIR}/sample/manifest.json`, 'utf8'));
  const files = m.files.map((f) => ({ name: f.name, data: new Uint8Array(readFileSync(`public/${DIR}/sample/${f.name}`)) }));
  assert.deepEqual(await verifyPack(files, m), { ok: true, problems: [] });
});
