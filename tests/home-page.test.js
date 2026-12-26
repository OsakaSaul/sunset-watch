// Row 5920: the suite home at scriptsold.com/home/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeAssets, scanBlock } from '../scripts/home-page.mjs';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const html = homeAssets()['home/index.html'];
const scanHtml = readFileSync(join(root, 'public', 'scan', 'index.html'), 'utf8');

test('the home carries the Scan page form unchanged (same ids, same script) and is noindex until the swap', () => {
  for (const id of ['scan-form', 'code', 'files', 'scan-btn', 'box-read', 'example', 'example-btn', 'clear-btn', 'results', 'findings', 'card-tpl']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('<script type="module" src="/scan/scan.js"></script>'));
  assert.ok(html.includes('<meta name="robots" content="noindex">'));
  assert.ok(html.includes("Your APIs die. Your code doesn't have to."));
  const note = /(<details id="how-read"[\s\S]*?<\/summary>\n)<p>[\s\S]*?<\/p>/;
  const a = scanBlock(scanHtml).replace(note, '$1');
  const b = scanHtml.slice(scanHtml.indexOf('<form id="scan-form"'), scanHtml.indexOf('</template>') + 11).replace(note, '$1');
  assert.equal(a, b);
  assert.ok(html.indexOf('<h1') < html.indexOf('id="scan-btn"') && html.indexOf('id="scan-btn"') < html.indexOf('class="lede"'), 'the box stands directly under the headline');
});

test('every button and link on the home has a tooltip; no outside data source, model or price is named', () => {
  for (const m of html.matchAll(/<(a|button)\b[^>]*>/g)) assert.ok(/\btitle="[^"]+"/.test(m[0]), m[0]);
  const text = html.replace(/<[^>]+>/g, ' ');
  for (const w of ['endoflife.date', 'npm', 'PyPI', 'RubyGems', 'Claude', 'GPT', 'Gemini', '$']) assert.ok(!text.includes(w), w);
  assert.ok(!/book a (call|demo)|schedule a call/i.test(text));
});
