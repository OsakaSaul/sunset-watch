// Row 6568: secret keys in a site's own scripts and its Supabase or Firebase back end, read from the code only.
// No request is made by the check; a key is never kept or shown in full.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exposureOf, mask, jwtPayload } from '../src/lib/exposure.js';
import { buildReport, fromExposure } from '../public/scan/report-model.js';
import { siteScan } from '../src/api/site-scan.js';
import { makeTestCtx } from './helpers/ctx.js';

// Built at run time, so no key-shaped string sits in this repository for secret scanners to flag.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (payload) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.${'s'.repeat(43)}`;
const STRIPE = ['sk', 'live', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4'].join('_');
const OPENAI = `sk-proj-${'a'.repeat(20)}T3BlbkFJ${'b'.repeat(20)}`;
const AWS = `AKIA${'ABCDEFGHIJKLMNOP'}`;
const GH = `ghp_${'x'.repeat(36)}`;
const ANON = jwt({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role: 'anon', iat: 1700000000 });
const SERVICE = jwt({ iss: 'supabase', ref: 'abcdefghijklmnopqrst', role: 'service_role', iat: 1700000000 });

const APP = `const s=createClient("https://abcdefghijklmnopqrst.supabase.co","${ANON}");
async function load(){const{data}=await s.from("profiles").select("*");await s.from('orders').insert({});await s.rpc("is_admin",{});await s.storage.from("avatars").upload("a",f);return Array.from("abc")}`;

test('known secret key formats are found, masked, and placed by file', () => {
  const x = exposureOf([{ kind: 'text', url: 'https://shoptest.com/assets/index-abc.js', text: `var a="${STRIPE}",b='${OPENAI}',c="${AWS}",d="${GH}";` }]);
  const ids = x.secrets.map((s) => s.id).sort();
  assert.deepEqual(ids, ['aws', 'github', 'openai', 'stripe-secret']);
  const stripe = x.secrets.find((s) => s.id === 'stripe-secret');
  assert.equal(stripe.masked, 'sk_live_...M3n4');
  assert.equal(stripe.file, 'index-abc.js');
  assert.ok(!JSON.stringify(x).includes(STRIPE), 'the full key is never kept');
  assert.ok(!JSON.stringify(x).includes(OPENAI));
});

test('public keys are not secrets: the Supabase anon key, publishable keys, test Stripe keys, a Firebase web key', () => {
  const x = exposureOf([{ kind: 'text', url: 'https://a.com/x.js', text: `${APP} pk_live_${'z'.repeat(24)} sk_test_${'z'.repeat(24)} AIza${'Q'.repeat(35)} sb_publishable_${'p'.repeat(30)}` }]);
  assert.deepEqual(x.secrets, []);
});

test('Supabase: the project, its public key and what the browser code reads; a service_role key is a secret', () => {
  const x = exposureOf([{ kind: 'text', url: 'https://a.com/x.js', text: APP }]);
  assert.equal(x.supabase.project, 'abcdefghijklmnopqrst');
  assert.equal(x.supabase.anon_key, true);
  assert.deepEqual(x.supabase.tables, ['orders', 'profiles']);
  assert.deepEqual(x.supabase.rpcs, ['is_admin']);
  assert.deepEqual(x.supabase.buckets, ['avatars']);
  const y = exposureOf([{ kind: 'text', url: 'https://a.com/x.js', text: `${APP};const admin="${SERVICE}"` }]);
  assert.equal(y.secrets.length, 1);
  assert.equal(y.secrets[0].id, 'supabase-service-role');
  assert.match(y.secrets[0].masked, /^eyJ\.\.\. \(role service_role\) \.\.\.s{4}$/);
  assert.equal(jwtPayload(SERVICE).role, 'service_role');
  assert.equal(jwtPayload('not.a.jwt'), null);
});

test('Firebase: a web config and the services the code uses', () => {
  const t = `firebase.initializeApp({apiKey:"AIza${'Q'.repeat(35)}",authDomain:"shop-1.firebaseapp.com",projectId:"shop-1",storageBucket:"shop-1.appspot.com"});getFirestore();`;
  const x = exposureOf([{ kind: 'text', url: 'https://a.com/x.js', text: t }]);
  assert.deepEqual(x.firebase, { project: 'shop-1', firestore: true, rtdb: false, storage: false });
  assert.equal(exposureOf([{ kind: 'text', url: 'u', text: 'projectId:"shop-1"' }]).firebase, null);
});

test('a plain page finds nothing, and URLs-only sources are skipped', () => {
  const x = exposureOf([{ kind: 'url', url: 'https://a.com/x.js' }, { kind: 'text', url: 'https://a.com/', text: '<p>Array.from("abc") sk_live_ short</p>' }]);
  assert.deepEqual(x, { secrets: [], supabase: null, firebase: null, scripts_read: 1 });
  assert.equal(mask('-----BEGIN PRIVATE KEY-----', 0), '-----BEGIN ... PRIVATE KEY----- (contents not shown)');
});

test('the report: a key is Broken now and first in the to-do list; a back end is a setting to check, never called open', () => {
  const exposure = exposureOf([{ kind: 'text', url: 'https://a.com/assets/app.js', text: `${APP};var k="${OPENAI}"` }]);
  const r = buildReport({ findings: [{ name: 'Bootstrap', version: '4.6.2', status: 'behind', evidence: ['x'] }], exposure });
  assert.equal(r.todo[0].title, "An OpenAI API key is in the page's JavaScript");
  assert.equal(r.todo[0].section, 'broken');
  assert.match(r.todo[0].seen, /^sk-proj\.\.\.bbbb in app\.js$/);
  const supa = r.todo.find((i) => /Supabase/.test(i.title));
  assert.equal(supa.section, 'better');
  assert.match(supa.seen, /profiles/);
  assert.match(supa.why, /We did not try/);
  assert.ok(!/is open|are open|exposed data/i.test(JSON.stringify(r.todo)));
  assert.deepEqual(r.keys_checked, { scripts: 1, found: 1 });
  assert.deepEqual(fromExposure(null), []);
  assert.equal(buildReport({}).keys_checked, null);
});

test('the site scan keeps the exposure, masked, with no extra request', async () => {
  const t = await makeTestCtx();
  const calls = [];
  const page = '<html><head><script src="/assets/app.js"></script></head><body><h1>Shop</h1></body></html>';
  t.ctx.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
    if (u === 'https://shoptest.com/') return new Response(page, { status: 200, headers: { 'content-type': 'text/html' } });
    if (u === 'https://shoptest.com/assets/app.js') return new Response(`${APP};var k="${STRIPE}"`, { status: 200 });
    return new Response('{}', { status: 404 });
  };
  const req = new Request('https://scriptsold.com/scan/api/site', { method: 'POST', headers: { origin: 'https://scriptsold.com', 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' }, body: JSON.stringify({ url: 'shoptest.com' }) });
  const j = await (await siteScan(t.ctx, req)).json();
  assert.equal(j.result.exposure.secrets[0].masked, 'sk_live_...M3n4');
  assert.equal(j.result.exposure.supabase.project, 'abcdefghijklmnopqrst');
  const row = await t.ctx.db.prepare('SELECT result_json FROM site_scans WHERE domain = ?').bind('shoptest.com').first();
  assert.ok(!row.result_json.includes(STRIPE), 'the stored result has no full key');
  assert.ok(!calls.some((u) => /supabase\.co|stripe|firebase/.test(u)), 'nothing is asked of the back end or the key issuer');
});
