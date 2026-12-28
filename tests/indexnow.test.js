import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../src/generated/registry.js';
import { browserRegistry } from '../src/lib/browser-registry.js';
import { INDEXNOW_KEY, SITE_ORIGIN } from '../scripts/site-pages.mjs';
import { changedAddresses, manifestOf, ping, run, ENDPOINT } from '../scripts/indexnow.mjs';
import { spyConsole } from './helpers/console-spy.js';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const reg = browserRegistry(REGISTRY);
const fakeReader = (overrides = {}) => (f) => overrides[f] ?? `content of ${f}`;
const dir = () => mkdtempSync(join(tmpdir(), 'inow-'));
function fakeFetch(status = 200) {
  const calls = [];
  return { calls, fetch: async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { status }; } };
}

test('the manifest covers every page meant to be found and the feed, by address', () => {
  const m = manifestOf(reg, fakeReader());
  const keys = Object.keys(m);
  for (const a of ['/', '/about', '/privacy', '/calendar/', '/feed.xml', '/calendar/circleci-graphql-unstable/', '/service/proxycurl/', '/migrate/', '/migrate/shopify-script-tags-to-app-embed-blocks/']) assert.ok(keys.includes(a), a);
  assert.ok(!keys.some((k) => k.endsWith('.ics') || k.includes('confirm') || k.includes('manage') || k.includes('404')), 'pages reached from emailed links, the 404 page and the .ics files are not sent');
  assert.ok(Object.values(m).every((h) => /^[0-9a-f]{64}$/.test(h)));
  assert.equal(keys.length, 3 + 1 + 22 + 134 + 1 + 4 + 14 + 6 + 2 + 52 + 18 + 6 + 2); // row 7189: Lusha v2 ended: its shutdown page became a graveyard page and an alternative page; row 6429: + 2 announced shutdowns and their 2 service pages; row 6022: 19 more services, 16 more graveyard pages, 6 vendor hubs // row 5994: 12 more announced shutdowns, 71 more services, 52 more graveyard pages; + the /migrate/ hub and its 3 guides (T9982), + the graveyard hub, 10 pages and 3 alternative pages (row 5895), + 6 repaired graveyard pages (row 5918) + 2 graveyard pages published from vendor notices read in the archive (row 5925)
});

test('only new or changed addresses are picked', () => {
  const a = manifestOf(reg, fakeReader());
  assert.deepEqual(changedAddresses(a, a), []);
  assert.deepEqual(changedAddresses(a, {}).length, Object.keys(a).length);
  const b = manifestOf(reg, fakeReader({ 'about.html': 'edited', 'calendar/index.html': 'edited too' }));
  assert.deepEqual(changedAddresses(b, a), ['/about', '/calendar/']);
  const smaller = { ...a };
  delete smaller['/calendar/circleci-graphql-unstable/'];
  assert.deepEqual(changedAddresses(a, smaller), ['/calendar/circleci-graphql-unstable/'], 'a new page is sent');
});

test('ping posts one JSON request to the IndexNow endpoint with host, key location and the address list', async () => {
  const f = fakeFetch(202);
  const r = await ping({ fetchImpl: f.fetch, host: 'watch.scriptsold.com', urls: [`${SITE_ORIGIN}/calendar/`, `${SITE_ORIGIN}/feed.xml`] });
  assert.deepEqual(r, { ok: true, status: 202, count: 2 });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, ENDPOINT);
  assert.equal(f.calls[0].init.method, 'POST');
  assert.deepEqual(f.calls[0].body.urlList, [`${SITE_ORIGIN}/calendar/`, `${SITE_ORIGIN}/feed.xml`]);
  assert.equal(f.calls[0].body.host, 'watch.scriptsold.com');
  assert.equal(f.calls[0].body.keyLocation, `https://watch.scriptsold.com/${INDEXNOW_KEY}.txt`);
  assert.equal(f.calls[0].body.key, INDEXNOW_KEY);
  assert.equal((await ping({ fetchImpl: fakeFetch(403).fetch, host: 'h', urls: ['https://h/'] })).ok, false);
  assert.equal((await ping({ fetchImpl: async () => { throw new TypeError('down'); }, host: 'h', urls: ['https://h/'] })).ok, false);
  assert.deepEqual(await ping({ fetchImpl: f.fetch, host: 'h', urls: [] }), { ok: true, status: 0, count: 0 });
});

test('the key file the ping points at is the one the build writes, and it holds the key', () => {
  assert.equal(readFileSync(join(root, 'public', `${INDEXNOW_KEY}.txt`), 'utf8'), INDEXNOW_KEY);
});

test('run sends only changed addresses, writes its record only after success, and sends nothing the second time', async () => {
  const statePath = join(dir(), 'state.json');
  const f = fakeFetch(200);
  const first = await run({ site: SITE_ORIGIN, fetchImpl: f.fetch, statePath, registry: reg, readFile: fakeReader() });
  assert.equal(first.sent, 265);
  assert.equal(f.calls.length, 1);
  assert.ok(existsSync(statePath));
  const second = await run({ site: SITE_ORIGIN, fetchImpl: f.fetch, statePath, registry: reg, readFile: fakeReader() });
  assert.equal(second.sent, 0);
  assert.equal(f.calls.length, 1, 'no request when nothing changed');
  const third = await run({ site: SITE_ORIGIN, fetchImpl: f.fetch, statePath, registry: reg, readFile: fakeReader({ 'calendar/index.html': 'new list' }) });
  assert.equal(third.sent, 1);
  assert.deepEqual(f.calls[1].body.urlList, [`${SITE_ORIGIN}/calendar/`]);
});

test('a failed ping leaves the record alone, so the next deploy sends the same addresses again', async () => {
  const statePath = join(dir(), 'state.json');
  const bad = fakeFetch(429);
  const r = await run({ site: SITE_ORIGIN, fetchImpl: bad.fetch, statePath, registry: reg, readFile: fakeReader() });
  assert.equal(r.failed, true);
  assert.ok(!existsSync(statePath));
  assert.match(r.message, /sends these again/);
  const good = fakeFetch(200);
  assert.equal((await run({ site: SITE_ORIGIN, fetchImpl: good.fetch, statePath, registry: reg, readFile: fakeReader() })).sent, 265);
});

test('nothing is sent for any address but the production one (workers.dev, localhost, a look-alike)', async () => {
  for (const site of ['https://sunset-watch.example.workers.dev', 'http://localhost:8787', 'https://watch.scriptsold.com.evil.example', undefined, 'https://scriptsold.com']) {
    const f = fakeFetch();
    const r = await run({ site, fetchImpl: f.fetch, statePath: join(dir(), 's.json'), registry: reg, readFile: fakeReader() });
    assert.equal(r.sent, 0);
    assert.match(r.skipped, /not the production address/);
    assert.equal(f.calls.length, 0, String(site));
  }
});

test('a dry run says what it would send and sends and writes nothing', async () => {
  const statePath = join(dir(), 's.json');
  const f = fakeFetch();
  const r = await run({ site: SITE_ORIGIN, fetchImpl: f.fetch, statePath, registry: reg, readFile: fakeReader(), dryRun: true });
  assert.equal(r.dryRun, true);
  assert.equal(r.changed.length, 265);
  assert.equal(f.calls.length, 0);
  assert.ok(!existsSync(statePath));
});

test('the key is never printed or logged, and the record holds only hashes', async () => {
  const spy = spyConsole();
  const statePath = join(dir(), 's.json');
  try {
    await run({ site: SITE_ORIGIN, fetchImpl: fakeFetch(500).fetch, statePath, registry: reg, readFile: fakeReader() });
    await run({ site: SITE_ORIGIN, fetchImpl: fakeFetch(200).fetch, statePath, registry: reg, readFile: fakeReader() });
  } finally { spy.restore(); }
  assert.ok(!spy.text().includes(INDEXNOW_KEY));
  assert.ok(!readFileSync(statePath, 'utf8').includes(INDEXNOW_KEY));
  const src = readFileSync(join(root, 'scripts', 'indexnow.mjs'), 'utf8');
  assert.ok(!src.includes(INDEXNOW_KEY), 'the key is not written in the script');
  assert.ok(!/console\.(log|error|warn)\([^)]*key/i.test(src));
});

test('the record file is ignored by git', () => {
  assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /^\.indexnow-state\.json$/m);
});

test('the deploy script runs the ping only for the production address, only after its checks pass, and only through the script', () => {
  const ps = readFileSync(join(root, 'scripts', 'deploy.ps1'), 'utf8');
  assert.match(ps, /node scripts\/indexnow\.mjs --site/);
  assert.match(ps, /\$Url -eq 'https:\/\/watch\.scriptsold\.com'/);
  assert.ok(ps.indexOf('node scripts/indexnow.mjs') > ps.indexOf('if ($failed.Count -gt 0)'), 'after the checks');
  assert.ok(!/api\.indexnow\.org/.test(ps), 'the address of the service is in one place, the script');
});
