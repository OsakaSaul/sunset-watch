// Row 6022: vendor hubs at /vendor/<slug>/ list every tracked item of one vendor: published pages (ended and coming,
// the coming ones also in the Sunset Calendar) and held entries with the reason they have no page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { graveyardAssets, VENDOR_HUBS, vendorHubOf } from '../scripts/graveyard.mjs';
import { browserRegistry } from '../src/lib/browser-registry.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const full = JSON.parse(readFileSync(join(root, 'data', 'registry.json'), 'utf8'));
const g = graveyardAssets(browserRegistry(full));

test('every vendor with published entries and at least 3 tracked items gets a hub listing all of them', () => {
  assert.deepEqual(g.hubs.map((h) => h.slug), ['microsoft', 'aws', 'google', 'github', 'meta', 'x']);
  for (const h of g.hubs) {
    const html = g.files[`vendor/${h.slug}/index.html`];
    assert.ok(html, h.slug);
    assert.ok(g.pages.includes(`vendor/${h.slug}/index.html`), `${h.slug}: listed for search engines`);
    const mine = full.apis.filter((a) => vendorHubOf(a.id)?.[0] === h.slug);
    assert.equal(h.published + h.held, mine.length, `${h.slug}: every tracked item counted`);
    for (const id of g.published.filter((id) => vendorHubOf(id)?.[0] === h.slug)) assert.ok(html.includes(`href="/graveyard/${id}/"`), `${h.slug}: links ${id}`);
    for (const x of g.held.filter((x) => vendorHubOf(x.id)?.[0] === h.slug)) assert.ok(html.includes(`href="/service/${x.id}/"`), `${h.slug}: lists held ${x.id}`);
  }
});

test('a hub with end dates ahead points to the Sunset Calendar, and the graveyard hub and entry pages link the vendor hub', () => {
  const ms = g.files['vendor/microsoft/index.html'];
  assert.match(ms, /<h2>Coming up<\/h2>/);
  assert.ok(ms.includes('href="/sunset-calendar.ics"'));
  assert.ok(ms.includes('bing-maps-enterprise'), 'a 2028 end date is listed');
  assert.ok(g.files['graveyard/index.html'].includes('href="/vendor/aws/"'));
  assert.ok(g.files['graveyard/aws-qldb/index.html'].includes('href="/vendor/aws/"'));
  assert.ok(VENDOR_HUBS.every(([slug]) => /^[a-z]+$/.test(slug)));
});
