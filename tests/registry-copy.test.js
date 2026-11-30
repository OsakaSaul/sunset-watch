// The registry starts as a copy of scriptsold's, and detect.js is an unchanged copy. These tests record
// what was copied and from where, so the copy can be checked and never edited by accident.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const registry = JSON.parse(readFileSync(join(root, 'data', 'registry.json'), 'utf8'));
const sha = (b) => createHash('sha256').update(b).digest('hex');

test('the registry records where it was copied from, when, and the 22 baseline ids', () => {
  const c = registry.copied;
  assert.equal(c.from, 'scriptsold@744da3d');
  assert.equal(c.on, '2026-11-30');
  assert.match(c.original_sha256, /^[0-9a-f]{64}$/);
  assert.equal(c.baseline_ids.length, 22);
  assert.equal(new Set(c.baseline_ids).size, 22);
  for (const id of c.baseline_ids) assert.ok(registry.apis.some((a) => a.id === id), `baseline id ${id} is in the registry`);
});

test('the starting data is the 22 entries: 15 ended, 2 scheduled, 5 moved', () => {
  // An entry the maintainer later updated keeps its starting status as the first item of its history.
  const counts = {};
  for (const a of registry.apis.filter((x) => registry.copied.baseline_ids.includes(x.id))) {
    const first = a.history && a.history.length ? a.history[0].status : a.status;
    counts[first] = (counts[first] || 0) + 1;
  }
  assert.deepEqual(counts, { ended: 15, scheduled: 2, moved: 5 });
});

test('every starting entry has a dated source link', () => {
  for (const a of registry.apis.filter((x) => registry.copied.baseline_ids.includes(x.id))) {
    assert.match(a.source.url, /^https:\/\//, a.id);
    assert.match(a.source.read_on, /^\d{4}-\d{2}-\d{2}$/, a.id);
  }
});

test('public/engine/detect.js is an unchanged copy of scriptsold/src/detect.js', () => {
  const rec = registry.copied.detect;
  assert.equal(rec.copied_to, 'public/engine/detect.js');
  assert.equal(sha(readFileSync(join(root, rec.copied_to))), rec.sha256);
});
