// Row 6103: scriptsold.com/how-to-escape-a-dead-api (How to series, episode 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { escapeAssets, STEPS, DIR } from '../scripts/escape-page.mjs';
import { getawayCars } from '../public/how-to-escape-a-dead-api/cars.js';

const html = escapeAssets()[`${DIR}.html`];

test('escape page: every control and link has a tooltip, nothing inline, our own art on our own domain', () => {
  for (const tag of html.match(/<(a|button|input|textarea|img)\b[^>]*>/g)) assert.match(tag, /\btitle="[^"]+"/, tag);
  assert.doesNotMatch(html, /<script>|<style|\sstyle="|\son[a-z]+="/);
  for (const src of html.match(/(?:src|srcset|href)="\/[^"]+"/g).map((s) => s.split('"')[1])) {
    if (src.startsWith(`/${DIR}/`)) assert.ok(existsSync(`public${src}`), src);
  }
  for (const [img] of STEPS) assert.ok(existsSync(`public/${DIR}/${img}`), img);
  assert.ok(existsSync(`public/${DIR}/og.png`));
  assert.match(html, new RegExp(`og:image" content="https://scriptsold\\.com/${DIR}/og\\.png"`));
  // the only other site named is the series' episode 1 on the sister site
  const others = (html.replace(/placeholder="[^"]*"/g, "").match(/https?:\/\/[^"'\s<]+/g) || []).filter((u) => !u.startsWith('https://scriptsold.com'));
  // release 12-23: the shared menu links the calendar on watch.scriptsold.com (our own)
  assert.deepEqual([...new Set(others)].filter((u) => !u.startsWith('https://watch.scriptsold.com/')), ['https://mentionfox.com/how-to-rob-a-brand']);
  assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), /\b(openai|anthropic|claude|gpt|gemini|fal\.ai|flux|banana|wikipedia|osv\.dev|deps\.dev)\b/i);
});

test('escape page: the try box runs the in-page check, and the policy lets it read public repositories only', () => {
  assert.match(html, /<form id="ef"/);
  assert.match(html, /<script type="module" src="\/how-to-escape-a-dead-api\/escape\.js"><\/script>/);
  const headers = readFileSync('public/_headers', 'utf8');
  const block = headers.split('\n/how-to-escape-a-dead-api\n')[1].split('\n#')[0];
  // Row 6117: plus the PostHog hosts /scan/ph.js loads from and sends to.
  assert.match(block, /connect-src 'self' https:\/\/api\.github\.com https:\/\/raw\.githubusercontent\.com https:\/\/gitlab\.com https:\/\/dev\.azure\.com https:\/\/us\.i\.posthog\.com https:\/\/us-assets\.i\.posthog\.com;/);
  assert.match(block, /script-src 'self' https:\/\/us-assets\.i\.posthog\.com; style-src 'self'/);
  assert.match(readFileSync('wrangler.toml', 'utf8'), /"scriptsold\.com\/how-to-escape-a-dead-api\*"/);
});

test('escape page: the getaway cars are the dying things that name somewhere to move, the dying first', () => {
  const f = { lanes: { sure: [{ name: 'a', fix: 'move to b' }, { name: 'c', fix: '' }], likely: [{ name: 'd', fix: 'move to e' }], safe: [{ name: 'x', fix: 'move to y' }] } };
  assert.deepEqual(getawayCars(f).map((c) => c.name), ['a', 'd']);
});

test('the shared footer carries one link to the escape page', () => {
  const about = readFileSync('public/about.html', 'utf8');
  assert.equal((about.match(/href="https:\/\/scriptsold\.com\/how-to-escape-a-dead-api"/g) || []).length, 1);
});

test('escape page: its scans are counted like the Scan and Prescience pages', async () => {
  const { startSource } = await import('../src/api/scan-start.js');
  assert.equal(startSource('/how-to-escape-a-dead-api/'), '/how-to-escape-a-dead-api/');
  assert.match(readFileSync(`public/${DIR}/escape.js`, 'utf8'), /from: '\/how-to-escape-a-dead-api\/'/);
});
