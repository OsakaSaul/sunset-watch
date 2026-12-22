// Release 12-23: every scriptsold.com page this Worker serves has the one main menu (src/lib/main-nav.js), the same items
// in the same order with the same words; watch.scriptsold.com keeps its own. The Doomsday launch page has no menu on
// purpose (its footer links to the rest).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MAIN_NAV, mainNav } from '../src/lib/main-nav.js';
import { handle } from '../src/worker.js';
import { makeTestCtx } from './helpers/ctx.js';

const ROOT = join(import.meta.dirname, '..');
const toml = readFileSync(join(ROOT, 'wrangler.toml'), 'utf8');
const rx = (g) => new RegExp('^' + g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
const ROUTES = [...toml.match(/^routes\s*=\s*\[(.*)\]/m)[1].matchAll(/pattern = "scriptsold\.com([^"]*)"/g)].map((m) => rx(m[1]));
const SKIP = new Set(['/privacy']);   // shared with watch.scriptsold.com, which has its own menu
const plain = (html) => html.replace(/ aria-current="page"/g, '');

function* htmlFiles(dir) {
  for (const name of readdirSync(dir)) {
    const f = join(dir, name);
    if (statSync(f).isDirectory()) yield* htmlFiles(f);
    else if (name.endsWith('.html')) yield f;
  }
}

test('one menu: every scriptsold.com page with a main menu has the shared one', () => {
  const want = plain(mainNav());
  const bad = [];
  let seen = 0;
  for (const f of htmlFiles(join(ROOT, 'public'))) {
    const rel = f.slice(join(ROOT, 'public').length).replace(/\\/g, '/');
    const path = rel.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
    if (SKIP.has(path) || !ROUTES.some((r) => r.test(path))) continue;
    const navs = readFileSync(f, 'utf8').match(/<nav aria-label="Main">[\s\S]*?<\/nav>/g) || [];
    // row 6043: the agencies page shows no prices and no link to them
    for (const n of navs) { seen++; if (plain(n) !== (path === '/for-agencies' ? plain(mainNav('', { noPricing: true })) : want)) bad.push(path); }
  }
  assert.ok(seen > 100, `only ${seen} menus found`);
  assert.deepEqual(bad, []);
});

test('one menu: the Worker\'s own pages (notices, a shared report, the price page) use it too', async () => {
  const t = await makeTestCtx({ env: { PRICE_PAGE_MIN: '1' } });
  const html = await (await handle(t.ctx, new Request('https://scriptsold.com/notices'))).text();
  assert.ok(plain(html).includes(plain(mainNav())), 'the notices page');
  assert.match(html, /aria-current="page" title="Shutdown and change notices/);
  assert.deepEqual(MAIN_NAV.map((n) => n.text), ['Scan', 'Projects', 'Calendar', 'Vendor notices', 'Pricing']);
  for (const n of MAIN_NAV) assert.ok(n.title.length > 10, `${n.text} has a tooltip`);
});
