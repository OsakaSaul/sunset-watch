// Row 6436: a check the Worker cannot finish (out of time or memory, so no catch runs) leaves plain words on the project,
// never a silent "Last check: Not yet"; a check that finishes clears them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recheckAndRecord, CUT_SHORT } from '../src/jobs/projects.js';
import { makeTestCtx } from './helpers/ctx.js';

const insert = (t, inputs) => t.db.rows("INSERT INTO projects (subscriber_id, kind, name, target, inputs_json, created_at, updated_at) VALUES (1, 'manifest', 'package.json', '', ?, '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z') RETURNING *", inputs)[0];

test('row 6436: a check that dies part way leaves the cut-short words; a finished check clears them', async () => {
  const t = await makeTestCtx();
  const dying = insert(t, '{not json');   // checkProject throws before it can record anything, like a Worker killed mid-check
  await assert.rejects(recheckAndRecord(t.ctx, dying));
  const row = t.db.rows('SELECT checked_at, check_error FROM projects WHERE id = ?', dying.id)[0];
  assert.equal(row.check_error, CUT_SHORT);
  assert.equal(row.checked_at, null);
  const fine = insert(t, JSON.stringify({ files: ['package.json'], packages: [], runtimes: [] }));
  await recheckAndRecord(t.ctx, fine);
  const ok = t.db.rows('SELECT checked_at, check_error FROM projects WHERE id = ?', fine.id)[0];
  assert.equal(ok.check_error, null);
  assert.ok(ok.checked_at);
});

test('row 6436: a save cut short by the Worker says it was saved, on both save buttons', async () => {
  const { cutShort, CUT_SHORT_SAVE } = await import('../public/lib/api.js');
  assert.equal(cutShort({ ok: false, status: 503, data: {} }), true);
  assert.equal(cutShort({ ok: false, status: 503, data: { error: 'Busy.' } }), false);
  assert.equal(cutShort({ ok: false, status: 409, data: {} }), false);
  assert.match(CUT_SHORT_SAVE, /^Saved, but/);
  for (const f of ['public/projects/projects.js', 'public/scan/save-project.js']) assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /cutShort\(/, f);
});
