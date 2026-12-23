// Row 6308: no service page is a dead end. Every one ends with the nearest replacement we can source, the Doomsday Check,
// the scan and the calendar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { whereNext } from '../scripts/site-pages.mjs';

test('row 6308: the successor named in the notice leads, unless the options already show it', () => {
  const a = { id: 'x', name: 'Old API', successor: { name: 'New API', url: 'https://example.com/new' }, replacement: { state: 'none' } };
  assert.match(whereNext(a, []), /nearest replacement, named in Old API's own notice: <a href="https:\/\/example\.com\/new"/);
  assert.doesNotMatch(whereNext(a, [{ url: 'https://example.com/new' }]), /nearest replacement/);
  const none = whereNext({ id: 'y', name: 'Gone API', replacement: { state: 'none' } }, []);
  assert.match(none, /No replacement for Gone API is recorded yet/);
  for (const h of [whereNext(a, []), none]) {
    assert.match(h, /href="https:\/\/scriptsold\.com\/doomsday"/);
    assert.match(h, /href="https:\/\/scriptsold\.com\/scan\/"/);
    assert.match(h, /href="\/calendar\/"/);
  }
});

test('row 6308: every built service page has "Where to go now" with the check and the calendar', () => {
  const dir = new URL('../public/service/', import.meta.url);
  const ids = readdirSync(dir);
  assert.ok(ids.length > 50);
  for (const id of ids) {
    const h = readFileSync(new URL(`${id}/index.html`, dir), 'utf8');
    assert.match(h, /<h2>Where to go now<\/h2>[\s\S]*scriptsold\.com\/doomsday[\s\S]*href="\/calendar\/"/, id);
  }
});
