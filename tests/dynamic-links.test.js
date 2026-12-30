// Row 7308: the change made for projects with Firebase Dynamic Links. Patches are applied with git itself, and the changed
// JavaScript, React Native, Python and PHP programs really run; no request may leave them for the old address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileFor, guessLang, helperText, makePatch, nameFor } from '../public/firebase-dynamic-links/patch.js';
import { isExport, linksIn, linkTable, readExport, redirectsFor, tableText, targetsOf } from '../public/firebase-dynamic-links/links.js';
import { appFiles, appLines, guessForm, readForm } from '../public/firebase-dynamic-links/files.js';
import { ENDS, endsLine, note, steps, tests } from '../public/firebase-dynamic-links/kit.js';
import { helpersModule } from '../scripts/dynamic-links-helpers.mjs';
import { linkLimiter, MAX_LINKS, resolveLinks } from '../src/api/dynamic-links.js';
import { pickFiles } from '../public/scan/repo.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const OLD = 'https://firebasedynamiclinks.googleapis.com/v1/shortLinks';
const one = (path, text, o) => makePatch([{ path, text }], 'own', o);
const rows = (r) => r.changed.flatMap((c) => c.rows.map((x) => x.after));
const hand = (r) => r.places.filter((p) => p.state === 'hand');
const known = (o) => new Map(Object.entries(o).map(([k, to]) => [k, { to, state: 'known' }]));
function applied(files, r) {
  const dir = mkdtempSync(join(tmpdir(), 'fdl-'));
  for (const f of files) { mkdirSync(dirname(join(dir, f.path)), { recursive: true }); writeFileSync(join(dir, f.path), f.text); }
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir });
  writeFileSync(join(dir, 'fix.patch'), r.diff + r.draftDiff);
  const g = spawnSync('git', ['apply', '--whitespace=nowarn', 'fix.patch'], { cwd: dir, encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  return dir;
}
const run = (cmd, args, cwd) => new Promise((ok) => { const p = spawn(cmd, args, { cwd }); let out = ''; let err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('error', () => ok({ code: null, out, err })); p.on('close', (code) => ok({ code, out, err })); });

test('helpers.js is the current copy of recipes/dynamic-links', () => {
  assert.equal(read('public/firebase-dynamic-links/helpers.js'), helpersModule());
  for (const k of ['js', 'cjs', 'ts', 'py', 'php', 'rn', 'rnts', 'dart', 'ktx', 'ktxNew', 'swift', 'DynamicLink', 'FirebaseDynamicLinks']) assert.doesNotMatch(helperText(k, 'own', { domain: 'go.example.com' }), /__[A-Z]+(_[A-Z]+)*__/, k);
});

test('only addresses count, not the page.link of a site generator', () => {
  for (const t of ['{% if page.link %}<a href="{{ page.link }}">', "x = site.page.link", 'this.page.link("a")', 'https://mypage.link/abc', 'https://a.page.link.example.com/x']) assert.deepEqual(linksIn(t), [], t);
  const kinds = (t) => linksIn(t).map((x) => [x.kind, x.id, x.to]);
  assert.deepEqual(kinds('See https://shop.page.link/Ab1C.'), [['short', 'https://shop.page.link/Ab1C', null]]);
  assert.deepEqual(kinds('[x](https://shop.page.link/Ab1C), and'), [['short', 'https://shop.page.link/Ab1C', null]]);
  assert.deepEqual(kinds('"https://shop.page.link/?link=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&apn=com.x"'), [['long', 'https://shop.page.link/?link=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&apn=com.x', 'https://example.com/a?b=1']]);
  assert.deepEqual(kinds('<string>applinks:shop.page.link</string>'), [['host', 'https://shop.page.link', null]]);
  assert.deepEqual(kinds('`https://shop.page.link/?link=${url}`'), [['made', 'https://shop.page.link', null]]);
});

test('an old address becomes the one it leads to, everywhere it stands', () => {
  const files = [{ path: 'a.html', text: '<a href="https://shop.page.link/a1">x</a> <a href="https://shop.page.link/gone">y</a>\n' }, { path: 'README.md', text: 'Get it: https://shop.page.link/a1.\r\nMore\r\n' }];
  const targets = known({ 'https://shop.page.link/a1': 'https://example.com/p?x=1&y="2' });
  targets.set('https://shop.page.link/gone', { to: null, state: 'gone' });
  const r = makePatch(files, 'own', { targets });
  assert.deepEqual(rows(r), ['<a href="https://example.com/p?x=1&amp;y=%222">x</a> <a href="https://shop.page.link/gone">y</a>', 'Get it: https://example.com/p?x=1&y=%222.']);
  assert.match(hand(r)[0].why, /already answers/);
  const dir = applied(files, r);
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), 'Get it: https://example.com/p?x=1&y=%222.\r\nMore\r\n', 'line ends stay');
  assert.match(hand(makePatch(files, 'own'))[0].why, /could not read/);
});

test('settings get the new domain when it is typed, and say so before', () => {
  const m = '<data android:host="shop.page.link" android:scheme="https"/>\n';
  assert.equal(hand(one('app/src/main/AndroidManifest.xml', m))[0].why.slice(0, 8), 'Type you');
  assert.deepEqual(rows(one('app/src/main/AndroidManifest.xml', m, { domain: 'go.example.com' })), ['<data android:host="go.example.com" android:scheme="https"/>']);
  assert.deepEqual(rows(one('ios/App.entitlements', '<string>applinks:shop.page.link</string>\n', { domain: 'go.example.com' })), ['<string>applinks:go.example.com</string>']);
  const fb = one('firebase.json', '{ "hosting": { "appAssociation": "AUTO", "rewrites": [ { "source": "/i/**", "dynamicLinks": true } ] } }\n');
  assert.equal(JSON.parse(rows(fb)[0]).hosting.rewrites[0].destination, '/open.html');
  assert.deepEqual(rows(one('pubspec.yaml', 'dependencies:\n  firebase_dynamic_links: ^5.4.0\n')), ['app_links: ">=6.3.0 <8.0.0"']);
  assert.deepEqual(rows(one('app/build.gradle', "dependencies {\n  implementation 'com.google.firebase:firebase-dynamic-links-ktx:21.1.0'\n  implementation 'com.google.firebase:firebase-dynamic-links'\n}\n")), ["implementation 'com.google.firebase:firebase-common:21.0.0'", "implementation 'com.google.firebase:firebase-common'"]);
  assert.match(rows(one('ios/Podfile', "  pod 'Firebase/DynamicLinks'\n"))[0], /^# /);
  assert.match(hand(one('package.json', '{ "dependencies": { "@react-native-firebase/dynamic-links": "^20.0.0" } }\n'))[0].why, /npm uninstall/);
  assert.deepEqual(one('Podfile.lock', '  - Firebase/DynamicLinks (6.0.0)\n').places, []);
});

const ASK = { dynamicLinkInfo: { domainUriPrefix: 'https://shop.page.link', link: 'https://example.com/invite?code=1', analyticsInfo: { googlePlayAnalytics: { utmSource: 'mail' } } }, suffix: { option: 'SHORT' } };
const WANT = 'https://go.example.com/invite?code=1&utm_source=mail';

test('JavaScript: fetch and axios programs run without the old service', async () => {
  const files = [
    { path: 'src/a.mjs', text: `const URL_ = '${OLD}?key=K';\nexport async function make(b) {\n  const r = await fetch(URL_, { method: 'POST', body: JSON.stringify(b) });\n  if (!r.ok) throw new Error((await r.json()).error.message);\n  return (await r.json()).shortLink;\n}\nconst b = ${JSON.stringify(ASK)};\nconsole.log(await make(b));\nmake({}).catch((e) => console.log(e.message));\n` },
    { path: 'src/b.cjs', text: `const axios = { post: async () => { throw new Error('asked'); } };\nasync function go() {\n  const { data } = await axios.post('${OLD}?key=K', { longDynamicLink: 'https://shop.page.link/?link=https%3A%2F%2Fexample.com%2Fa&apn=x' });\n  console.log(data.shortLink);\n}\ngo();\n` },
  ];
  const r = makePatch(files, 'own', { domain: 'go.example.com' });
  assert.deepEqual(hand(r), []);
  const dir = applied(files, r);
  const [a, b] = await Promise.all([run(process.execPath, ['src/a.mjs'], dir), run(process.execPath, ['src/b.cjs'], dir)]);
  assert.equal(a.out, `${WANT}\nLink parameter is empty\n`, a.err);
  assert.equal(b.out, 'https://go.example.com/a\n', b.err);
});

test('React Native: the import changes, the calls stay, links come through Linking', async () => {
  const files = [{ path: 'src/links.js', text: `import dynamicLinks from '@react-native-firebase/dynamic-links';\nexport const invite = (c) => dynamicLinks().buildShortLink({ link: 'https://example.com/i?c=' + c, domainUriPrefix: 'https://shop.page.link', analytics: { campaign: 'a b' } });\nexport const first = () => dynamicLinks().getInitialLink();\nexport const listen = (f) => dynamicLinks().onLink(f);\n` }];
  const r = makePatch(files, 'own', { domain: 'go.example.com' });
  const dir = applied(files, r);
  mkdirSync(join(dir, 'node_modules/react-native'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  writeFileSync(join(dir, 'node_modules/react-native/package.json'), '{"name":"react-native","type":"module","main":"i.js"}');
  writeFileSync(join(dir, 'node_modules/react-native/i.js'), "let f; export const Linking = { getInitialURL: async () => 'https://go.example.com/i?c=7&utm_source=x+y', addEventListener: (n, g) => { f = g; return { remove() { f = null; } }; }, fire: (url) => f && f({ url }) };\n");
  // React Native leaves the ending of a file out; Node wants it.
  writeFileSync(join(dir, 'src/links.js'), readFileSync(join(dir, 'src/links.js'), 'utf8').replace("'./dynamic-links-stand-in'", "'./dynamic-links-stand-in.js'"));
  writeFileSync(join(dir, 'go.js'), "import { Linking } from 'react-native'; import { invite, first, listen } from './src/links.js';\nconst got = []; const stop = listen((l) => got.push(l.url)); Linking.fire('https://go.example.com/z'); Linking.fire('https://elsewhere.example/z'); stop(); Linking.fire('https://go.example.com/y');\nconsole.log(JSON.stringify([await invite(5), await first(), got]));\n");
  const o = await run(process.execPath, ['go.js'], dir);
  assert.deepEqual(JSON.parse(o.out || 'null'), ['https://go.example.com/i?c=5&utm_campaign=a%20b', { url: 'https://go.example.com/i?c=7&utm_source=x+y', minimumAppVersion: null, utmParameters: { utm_source: 'x y' } }, ['https://go.example.com/z']], o.err);
  assert.match(makePatch([{ ...files[0], path: 'src/links.ts' }], 'own').added[0].text, /@ts-nocheck[\s\S]+FirebaseDynamicLinksTypes/);
});

test('Python: requests, a session and urlopen', async (t) => {
  const files = [{ path: 'app/links.py', text: `import json, sys, types\nimport urllib.request\nrequests = types.SimpleNamespace(post=lambda *a, **k: sys.exit("asked"))\nURL = "${OLD}?key=K"\nr = requests.post(URL, json=${JSON.stringify(ASK)})\nr.raise_for_status()\nprint(r.status_code, r.json()["shortLink"])\nprint(requests.post(URL, data=json.dumps({"longDynamicLink": "https://shop.page.link/?link=https%3A%2F%2Fexample.com%2Fa"})).json()["shortLink"])\nq = urllib.request.Request(URL, data=json.dumps({}).encode())\ntry:\n    urllib.request.urlopen(q)\nexcept Exception as e:\n    print(e.code, json.loads(e.read())["error"]["message"])\n` }];
  const r = makePatch(files, 'own', { domain: 'go.example.com' });
  assert.deepEqual(hand(r), []);
  const o = await run('python', ['-I', '-c', 'import sys, runpy; sys.path.insert(0, "app"); runpy.run_path("app/links.py")'], applied(files, r));
  if (o.code === null) return t.skip('no Python here');
  assert.equal(o.out.replace(/\r/g, ''), `200 ${WANT}\n200 https://go.example.com/a\n`.replace('200 https://go.example.com/a', 'https://go.example.com/a') + '400 Link parameter is empty\n', o.err);
});

test('PHP: file_get_contents and WordPress', async (t) => {
  const files = [{ path: 'lib/links.php', text: `<?php\nnamespace Shop;\nfunction make($b) {\n    $c = stream_context_create(['http' => ['method' => 'POST', 'content' => json_encode($b)]]);\n    return json_decode(file_get_contents('${OLD}?key=K', false, $c), true);\n}\necho make(['dynamicLinkInfo' => ['link' => 'https://example.com/invite?code=1', 'analyticsInfo' => ['googlePlayAnalytics' => ['utmSource' => 'mail']]]])['shortLink'], "\\n";\n$r = wp_remote_post('${OLD}?key=K', ['body' => '{"longDynamicLink":"https://shop.page.link/?link=https%3A%2F%2Fexample.com%2Fa"}']);\necho $r['response']['code'], ' ', json_decode($r['body'])->shortLink, "\\n";\n` }];
  const r = makePatch(files, 'own', { domain: 'go.example.com' });
  assert.deepEqual(hand(r), []);
  const o = await run('php', ['lib/links.php'], applied(files, r));
  if (o.code === null) return t.skip('no PHP here');
  assert.equal(o.out, `${WANT}\n200 https://go.example.com/a\n`, o.err);
});

test('apps: the calls stay and the stand-in comes beside them, marked as not compiled by us', () => {
  const dart = one('lib/ui/links.dart', "import 'package:firebase_dynamic_links/firebase_dynamic_links.dart';\nfinal s = FirebaseDynamicLinks.instance.onLink.listen(print);\n");
  assert.deepEqual([rows(dart), dart.added[0].path, dart.diff], [["import '../dynamic_links_stand_in.dart';"], 'lib/dynamic_links_stand_in.dart', '']);
  assert.match(one('lib/a.dart', "import 'package:firebase_dynamic_links/firebase_dynamic_links.dart';\nvoid f() { FirebaseDynamicLinks.instance.onLink(onSuccess: (l) async {}); }\n").added[0].text, /onSuccess/);
  const kt = 'package a\nimport com.google.firebase.dynamiclinks.ktx.dynamicLinks\nimport com.google.firebase.ktx.Firebase\nval d = Firebase.dynamicLinks\n';
  const android = makePatch([{ path: 'app/src/main/java/a/B.kt', text: kt }, { path: 'core/src/main/java/a/C.kt', text: kt }, { path: 'app/src/main/java/a/D.java', text: 'import com.google.firebase.dynamiclinks.FirebaseDynamicLinks;\n' }], 'own');
  assert.equal(android.added.filter((a) => /DynamicLink\.java$/.test(a.path)).length, 2, 'DynamicLink and ShortDynamicLink once');
  assert.equal(new Set(android.added.map((a) => a.path.split('/')[0])).size, 1);
  assert.equal(android.modules, 2);
  assert.ok(steps('own', android).some((s) => /2 modules/.test(s)));
  const swift = one('App/AppDelegate.swift', 'import UIKit\nimport FirebaseDynamicLinks\n');
  assert.match(rows(swift)[0], /^\/\/ /);
  const umbrella = one('App/AppDelegate.swift', 'import Firebase\nlet h = DynamicLinks.dynamicLinks().handleUniversalLink(u) { l, e in }\n');
  assert.deepEqual([umbrella.places[0].state, umbrella.added[0].path], ['draft', 'App/DynamicLinksStandIn.swift']);
  for (const r of [dart, android, swift, umbrella]) assert.ok(r.draftDiff && !r.diff && r.changed.length);
  assert.match(hand(one('App/AppDelegate.m', '#import <FirebaseDynamicLinks/FirebaseDynamicLinks.h>\n'))[0].why, /Objective-C/);
  assert.deepEqual(one('Pods/FirebaseDynamicLinks.framework/Headers/FIRDynamicLinks.h', '#import "FIRDynamicLink.h"\n').places, []);
});

test('what no change can do is said at its line', () => {
  assert.match(hand(one('a.go', `const u = "${OLD}?key="\n`))[0].why, /deep link itself/);
  assert.match(hand(one('a.js', `const u = \`https://firebasedynamiclinks.googleapis.com/v1/\${x}/linkStats?durationDays=7\`;\n`))[0].why, /counts/);
  assert.match(hand(one('a.js', 'const actionCodeSettings = { url, handleCodeInApp: true, dynamicLinkDomain: d };\n'))[0].why, /sign-in by email/);
  assert.equal(fileFor('js', hand(one('a.js', "x('https://shop.page.link')\n"))), undefined, 'no stand-in for a line that only needs the domain');
  assert.ok(fileFor('php', hand(one('a.php', `<?php $c = new Client(['base_uri' => '${OLD}']);\n`))));
  assert.deepEqual(one('a.js', `// ${OLD}\n`).places, []);
});

test('Google\'s export: targets, links that stand nowhere, redirects for an own domain', () => {
  const csv = { path: 'links.csv', text: '\uFEFFShort link,Deep link,apn,Link name\r\nhttps://shop.page.link/a1,"https://example.com/p?a=1,2",com.x,Spring\r\nhttps://go.example.com/i/b2,https://example.com/b,com.x,"A ""b"""\r\n' };
  assert.ok(isExport(csv) && !isExport({ path: 'x.csv', text: 'a,b\n1,2\n' }));
  assert.equal(readExport(csv.text)[1].name, 'A "b"');
  assert.equal(nameFor(guessLang(csv.text)), 'export.csv');
  const files = [csv, { path: 'a.md', text: 'x\nhttps://shop.page.link/a1\nhttps://shop.page.link/a1?x=1\n' }];
  const table = linkTable(files, targetsOf(files));
  assert.deepEqual(table.map((r) => [r.old, r.to, r.places]), [['https://shop.page.link/a1', 'https://example.com/p?a=1,2', ['a.md, line 2', 'a.md, line 3']], ['https://go.example.com/i/b2', 'https://example.com/b', []]]);
  assert.equal(tableText(table).split('\n')[1], 'https://shop.page.link/a1\thttps://example.com/p?a=1,2\ta.md, line 2; a.md, line 3');
  assert.deepEqual(JSON.parse(redirectsFor(table)).hosting.redirects, [{ source: '/i/b2', destination: 'https://example.com/b', type: 302 }]);
  assert.deepEqual(makePatch(files, 'own', { targets: targetsOf(files) }).places.map((p) => p.path), ['a.md', 'a.md'], 'the export itself is not changed');
});

test('the files for the new domain, and what cannot be right in the form', () => {
  const print = 'ab'.repeat(32);
  const v = readForm({ domain: 'https://Go.Example.com/', website: 'www.example.com/', pkg: 'com.example.app', prints: print, team: 'abcde12345', bundle: 'com.example.App', store: 'https://apps.apple.com/us/app/x/id123456789' });
  assert.deepEqual(v.wrong, {});
  const f = Object.fromEntries(appFiles(v).map((x) => [x.name, x.text]));
  const a = JSON.parse(f['assetlinks.json'])[0];
  assert.deepEqual([a.relation[0], a.target.package_name, a.target.sha256_cert_fingerprints[0].length], ['delegate_permission/common.handle_all_urls', 'com.example.app', 95]);
  assert.equal(JSON.parse(f['apple-app-site-association']).applinks.details[0].appID, 'ABCDE12345.com.example.App');
  assert.equal(JSON.parse(f['firebase.json']).hosting.headers.length, 2);
  assert.match(appLines(v)[0].text, /autoVerify="true"[\s\S]+android:host="go\.example\.com"/);
  assert.deepEqual(Object.keys(readForm({ domain: 'x.page.link', website: 'a b', pkg: 'app', prints: 'AA:BB', team: '1', bundle: 'x', store: 'abc' }).wrong).sort(), ['bundle', 'domain', 'pkg', 'prints', 'store', 'team', 'website']);
  assert.deepEqual(appFiles(readForm({})), []);
  assert.deepEqual(guessForm([{ path: 'app/build.gradle', text: "applicationId 'com.shop.app'" }, { path: 'a.html', text: 'https://s.page.link/?link=x&amp;ibi=com.shop.ios&amp;isi=987654321' }]), { pkg: 'com.shop.app', bundle: 'com.shop.ios', store: '987654321' });
});

test('open.html leads each device to its place', () => {
  const v = readForm({ website: 'https://www.example.com', pkg: 'com.example.app', store: '123456789' });
  const html = appFiles(v).find((x) => x.name === 'open.html').text;
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const visit = (agent) => {
    let to = '';
    const els = {};
    const el = (id) => (els[id] ||= { hidden: true });
    new Function('document', 'location', 'navigator', script)({ getElementById: el, createElement: () => ({}), head: { appendChild: (b) => { els.bar = b; } } }, { pathname: '/i', search: '?c=1', hash: '', host: 'go.example.com', href: 'https://go.example.com/i?c=1', replace: (x) => { to = x; } }, { userAgent: agent, maxTouchPoints: 0 });
    return { to, els };
  };
  assert.equal(visit('Windows').to, 'https://www.example.com/i?c=1');
  assert.equal(visit('Android 15').to, `https://play.google.com/store/apps/details?id=com.example.app&referrer=${encodeURIComponent('link=https://go.example.com/i?c=1')}`);
  const i = visit('iPhone');
  assert.deepEqual([i.to, i.els.store.href, i.els.bar.content], ['', 'https://apps.apple.com/app/id123456789', 'app-id=123456789, app-argument=https://go.example.com/i?c=1']);
});

test('the look-up asks for page.link addresses only and does not follow them', async () => {
  const asked = [];
  const answers = { a1: [302, 'https://example.com/p'], gone: [404, ''], shop: [302, 'https://play.google.com/store/apps/details?id=x'], loop: [302, 'https://shop.page.link/a1'], js: [302, 'intent://x'] };
  const ctx = { now: () => 1e12, fetch: async (url, init) => { asked.push([url, init.redirect]); const [status, to] = answers[url.split('/').pop()]; return new Response(null, { status, headers: to ? { location: to } : {} }); } };
  const post = (links, origin = 'https://scriptsold.com') => resolveLinks(ctx, new Request('https://scriptsold.com/firebase-dynamic-links/api/resolve', { method: 'POST', headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' }, body: JSON.stringify({ links }) }));
  const r = await (await post([...Object.keys(answers).map((k) => `https://shop.page.link/${k}`), 'http://127.0.0.1/', 'https://page.link.example.com/a', 'https://shop.page.link@evil.example/a', 5])).json();
  assert.deepEqual(r.links.map((x) => [x.state, x.to]), [['known', 'https://example.com/p'], ['gone', null], ['store', null], ['unknown', null], ['unknown', null]]);
  assert.ok(asked.length === 5 && asked.every(([u, how]) => u.startsWith('https://shop.page.link/') && how === 'manual'));
  assert.equal((await post(['https://example.com/'])).status, 400);
  assert.equal((await post(['https://shop.page.link/a1'], 'https://evil.example')).status, 403);
  asked.length = 0;
  await post(Array.from({ length: 30 }, () => 'https://shop.page.link/a1').map((x, i) => `${x}?${i}`).concat(Array.from({ length: 30 }, (_, i) => `https://shop.page.link/x${i}`)));
  assert.equal(asked.length, MAX_LINKS);
  let last; for (let i = 0; i < 41; i += 1) last = await post(['https://shop.page.link/a1']);
  assert.equal(last.status, 429);
  assert.ok(linkLimiter);
});

test('a repository is read with its settings and texts', () => {
  const tree = ['app/src/main/AndroidManifest.xml', 'README.md', 'src/a.js'].map((path) => ({ path, type: 'blob', size: 10, sha: 'x' }));
  const more = /(^|\/)(AndroidManifest\.xml|firebase\.json|[^/]+\.md)$/i;
  assert.deepEqual(pickFiles(tree, { more }).code.map((x) => x.path || x).sort(), tree.map((x) => x.path).sort());
  assert.deepEqual(pickFiles(tree).code.map((x) => x.path || x), ['src/a.js']);
});

test('the words follow the date and the change', () => {
  const r = one('src/links.js', "import d from '@react-native-firebase/dynamic-links';\n");
  assert.match(note(r, 'own', { now: ENDS - 1 }), /switches off[\s\S]+first installation/);
  assert.match(note(r, 'own', { now: ENDS + 1 }), /has switched off/);
  assert.match(endsLine(r, ENDS + 1), /^The service ended/);
  assert.ok(tests(r).some(([n]) => n === 'App not installed'));
  for (const t of [note(r, 'own'), ...steps('own', r), ...tests(r).flat()]) assert.doesNotMatch(t, /—|\$\d/);
});
