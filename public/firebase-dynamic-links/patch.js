// Row 7308: finds what uses Firebase Dynamic Links in a project and writes the change. Pure (tested); runs in the visitor's browser.
// Three kinds of change: an old address becomes the address it leads to; a line of settings gets the new domain; and code that
// makes or opens links stays as it is and gets a stand-in file with the old calls (recipes/dynamic-links, copied into helpers.js by
// the build). JavaScript, Python and PHP stand-ins run in our tests. Dart, Kotlin, Java and Swift are not compiled by us.
import { HELPERS } from './helpers.js';
import { COMMENT, commonDir, diffOf, dirOf, esc, heldNames, importRow, inside, isCjs, isTs, join, lineAt, lineStarts, newFileDiff, relative } from '../scan/fix/engine.js';
import { isExport, linksIn, safeAddress } from './links.js';

export const WAYS = ['own'];
const EXT = { js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', gs: 'js', py: 'py', php: 'php', dart: 'dart', kt: 'kt', java: 'java', swift: 'swift', m: 'objc', mm: 'objc', h: 'objc', go: 'go', cs: 'cs', rb: 'rb' };
const NAMES = { js: 'JavaScript', py: 'Python', php: 'PHP', dart: 'Dart', kt: 'Kotlin', java: 'Java', swift: 'Swift' };
export const langOf = (path) => EXT[(/\.([a-z]+)$/i.exec(path) || [])[1]?.toLowerCase()] || null;
const baseOf = (path) => path.split('/').pop();
const LOCK = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Podfile\.lock|pubspec\.lock|Package\.resolved|gradle\.lockfile|composer\.lock)$/i;
// The library's own code, copied into a repository.
const LIBRARY = /(^|\/)(com\/google\/firebase\/dynamiclinks|FirebaseDynamicLinks(\.framework|\.xcframework)?|io\/invertase\/firebase)\//;

/** The language or file kind of pasted text without a name. */
export function guessLang(text) {
  if (isExport({ path: 'export.csv', text })) return 'csv';
  if (/<\?php/.test(text)) return 'php';
  if (/<manifest\b|android:(host|scheme|name)=/.test(text)) return 'manifest';
  if (/<plist\b|<key>/.test(text)) return 'plist';
  if (/"dynamicLinks"\s*:\s*true/.test(text)) return 'firebase';
  if (/import\s+'package:|\bDynamicLinkParameters\(/.test(text)) return 'dart';
  if (/^\s*import\s+com\.google\.|\bval\s+\w+|\bfun\s+\w+\(/m.test(text)) return /;\s*$/m.test(text) ? 'java' : 'kt';
  if (/^\s*import\s+Firebase|DynamicLinks\.dynamicLinks\(\)|\bfunc\s+application\(/m.test(text)) return 'swift';
  if (/^\s*(implementation|api)[ (]/m.test(text)) return 'gradle';
  if (/^\s*pod\s+'/m.test(text)) return 'podfile';
  if (/^\s*firebase_dynamic_links:/m.test(text)) return 'pubspec';
  if (/^\s*(def|import|from)\s+\w|requests\.post/m.test(text) && !/\b(const|let|var)\s|require\(|=>|from\s+['"]/.test(text)) return 'py';
  if (/\b(const|let|var|await|function)\s|=>|require\(/.test(text)) return 'js';
  return /<\w+[\s>]/.test(text) ? 'html' : 'txt';
}
export const nameFor = (lang) => ({ csv: 'export.csv', manifest: 'AndroidManifest.xml', plist: 'Info.plist', firebase: 'firebase.json', dart: 'links.dart', java: 'Links.java', kt: 'Links.kt', swift: 'Links.swift', gradle: 'build.gradle', podfile: 'Podfile', pubspec: 'pubspec.yaml', py: 'links.py', php: 'links.php', js: 'links.js', html: 'page.html' })[lang] || 'links.txt';

const ADDRESS = /firebasedynamiclinks\.googleapis\.com/i;
const RN = /(['"])@react-native-firebase\/dynamic-links\1/g;
const DART = /(['"])package:firebase_dynamic_links\/[\w./]+\1/g;
const ANDROID = /^\s*import\s+(?:static\s+)?com\.google\.firebase\.dynamiclinks\b/;
const SWIFT = /^([ \t]*)(@\w+[ \t]+)?import[ \t]+FirebaseDynamicLinks[ \t]*(?=\r?$)/gm;

const WHY = {
  domain: 'Type your new link domain in the box below, then this line is written too.',
  unread: 'We could not read where this one leads. Google\'s export file has it: choose that file above.',
  gone: 'This address already answers "not found". Take the link out, or type in the page you meant.',
  store: 'This one led to an app store, not to a page. Google\'s export file has its deep link: choose that file above.',
  made: 'The address is put together here. What stands behind link= is the new address; the rest goes.',
  elsewhere: 'The address stands here, the call that uses it was not found. Under "Lines that need you" is the stand-in file; its first lines show how to use it.',
  stats: 'The counts of a link end too, and nothing keeps the old ones. Read them out before January 11, 2027.',
  auth: 'This setting belongs to sign-in by email. Bring Firebase Authentication to its newest version and take this setting out; Google\'s questions page links the guide for each system.',
  objc: 'Objective-C: take DynamicLinksStandIn.swift into the app, and import "YourApp-Swift.h" here instead of the Firebase header.',
  npm: 'Run: npm uninstall @react-native-firebase/dynamic-links',
  oldRn: 'Very old React Native Firebase (firebase.links()). Read the link with Linking.getInitialURL() and Linking.addEventListener.',
  plugin: 'This plugin is a wrapper around the ending service. Use your framework\'s own way to read the address that opened the app.',
  language: 'The new link is the deep link itself: use that value instead of asking this address.',
  spm: 'Take the package product FirebaseDynamicLinks out of the target.',
  plist: 'This list of domains was for the Firebase library. Take it out when the new version works; the domains themselves can stay yours.',
  pub: 'Replace this entry by hand: app_links: ">=6.3.0 <8.0.0"',
};

// One file: edits (positions in the text), places (row -> what), and which stand-ins it needs.
function readFile(f, { targets, domain }) {
  const { text, path } = f;
  const lang = langOf(path);
  const name = baseOf(path);
  const starts = lineStarts(text);
  const lines = text.split('\n');
  const out = { f, lang, edits: [], rows: new Map(), needs: new Set(), draft: false, long: [] };
  const comment = (row) => Boolean(lang && (COMMENT[lang] || COMMENT.js).test(lines[row]));
  // hand wins over a written change on the same row
  const place = (row, state, why = '') => { const now = out.rows.get(row); if (!now || (state === 'hand' && now.state !== 'hand')) out.rows.set(row, { state, why }); };
  const edit = (at, end, put, state = 'patched') => { if (out.edits.some((e) => at < e.end && end > e.at)) return; out.edits.push({ at, end, put }); place(lineAt(starts, at), state); if (state === 'draft') out.draft = true; };
  const each = (re, fn) => { for (const m of text.matchAll(re)) { const row = lineAt(starts, m.index); if (!comment(row)) fn(m, row); } };

  // 1. The addresses themselves.
  const markup = /\.(html?|xml|plist|entitlements|vue|svelte|astro|xhtml)$/i.test(path) || /^\s*<(\?xml|!doctype|html|plist|manifest)/i.test(text);
  const auth = /[aA]ctionCodeSettings|handleCodeInApp|sendSignInLink/.test(text);
  for (const x of linksIn(text)) {
    const row = lineAt(starts, x.at);
    if (comment(row)) continue;
    const whole = /long_?dynamic_?link/i.test(lines[row]) && x.kind !== 'host' && x.kind !== 'short';   // handed to the old call as it is
    if (x.kind === 'made' || whole) { place(row, 'hand', WHY.made); if (whole) out.long.push(row); continue; }
    if (x.kind === 'host') {
      if (domain) edit(x.hostAt, x.hostAt + x.host.length, domain); else place(row, 'hand', WHY.domain);
      continue;
    }
    const t = x.to ? { to: x.to } : targets.get(x.id);
    if (t && t.to) { const to = safeAddress(t.to); edit(x.at, x.end, markup ? to.replace(/&(?!amp;)/g, '&amp;') : to); }
    else place(row, 'hand', t && t.state === 'gone' ? WHY.gone : t && t.state === 'store' ? WHY.store : WHY.unread);
  }

  // 2. Settings.
  if (name === 'firebase.json' && /"dynamicLinks"\s*:\s*true/.test(text)) {
    each(/"dynamicLinks"\s*:\s*true/g, (m) => edit(m.index, m.index + m[0].length, '"destination": "/open.html"'));
    each(/"appAssociation"\s*:\s*"AUTO"/g, (m) => edit(m.index, m.index + m[0].length, '"appAssociation": "NONE"'));
  }
  each(/\b(setDynamicLinkDomain|dynamicLinkDomain|dynamic_link_domain)\b/g, (m, row) => { if (auth) place(row, 'hand', WHY.auth); });
  if (/\.gradle(\.kts)?$/.test(name)) {
    each(/com\.google\.firebase:firebase-dynamic-links(?:-ktx)?(:[^'"@\s)]+)?/g, (m) => edit(m.index, m.index + m[0].length, `com.google.firebase:firebase-common${m[1] ? ':21.0.0' : ''}`, 'draft'));
    each(/com\.google\.firebase:firebase-invites\b|play-services-appinvite\b/g, (m, row) => place(row, 'hand', WHY.plugin));
  } else if (/\.toml$/.test(name)) each(/firebase-dynamic-links/g, (m, row) => place(row, 'hand', 'Name com.google.firebase:firebase-common here instead.'));
  if (name === 'pubspec.yaml') each(/^([ \t]+)firebase_dynamic_links(?:_platform_interface|_web)?:([^\r\n]*)/gm, (m, row) => { if (m[2].trim() && !/^#/.test(m[2].trim())) edit(m.index, m.index + m[0].length, `${m[1]}app_links: ">=6.3.0 <8.0.0"`, 'draft'); else place(row, 'hand', WHY.pub); });
  if (name === 'Podfile') each(/^([ \t]*)(pod\s+['"](?:Firebase\/DynamicLinks|FirebaseDynamicLinks)['"])/gm, (m) => edit(m.index + m[1].length, m.index + m[0].length, `# ends on 11 January 2027: ${m[2]}`, 'draft'));
  if (/\.plist$/i.test(name)) each(/<key>FirebaseDynamicLinksCustomDomains<\/key>/g, (m, row) => place(row, 'hand', WHY.plist));
  if (name === 'Package.swift') each(/FirebaseDynamicLinks/g, (m, row) => place(row, 'hand', WHY.spm));
  if (name === 'package.json') {
    each(/"@react-native-firebase\/dynamic-links"\s*:/g, (m, row) => place(row, 'hand', WHY.npm));
    each(/"(?:@capacitor-firebase\/dynamic-links|[\w@/-]*cordova-plugin-firebase-dynamiclinks|capacitor-firebase-dynamic-links|expo-firebase-dynamic-links)"\s*:/g, (m, row) => place(row, 'hand', WHY.plugin));
  }
  if (LIBRARY.test(path)) return out;

  // 3. Code that makes or opens links.
  if (lang === 'dart') each(DART, (m) => { edit(m.index, m.index + m[0].length, '', 'draft'); out.needs.add('dart'); });
  if (lang === 'kt' || lang === 'java') lines.forEach((l, i) => {
    if (!ANDROID.test(l)) return;
    out.needs.add('android');
    out.draft = true;
    if (lang === 'kt') { if (/dynamiclinks\.ktx\b/.test(l)) out.needs.add('ktx'); else if (/dynamiclinks\.(\*|dynamicLinks?|shortLinkAsync|component\d|\w+Parameters)\s*$/.test(l) && !/dynamiclinks\.DynamicLink\b/.test(l)) out.needs.add('ktxNew'); }
    if (![...out.rows.values()].some((r) => r.same)) out.rows.set(i, { state: 'draft', why: 'This file stays as it is: the stand-in has the same names.', same: true });
  });
  if (lang === 'swift') {
    each(SWIFT, (m) => { edit(m.index, m.index + m[0].length, `${m[1]}// DynamicLinksStandIn.swift, a file of this app, has these calls now.`, 'draft'); out.needs.add('swift'); });
    // Older projects get the names through "import Firebase": the file stays, the stand-in has the names.
    if (!out.needs.has('swift') && /^\s*import\s+Firebase\s*$/m.test(text)) {
      const row = lines.findIndex((l, i) => !comment(i) && /\bDynamicLinks\.dynamicLinks\(\)|\bDynamicLinkComponents\(/.test(l));
      if (row !== -1) { out.needs.add('swift'); out.draft = true; place(row, 'draft', 'This file stays as it is: the stand-in has the same names.'); }
    }
  }
  if (lang === 'objc') each(/^\s*(?:#import\s*[<"].*(?:FIRDynamicLinks?|FirebaseDynamicLinks)\.h[>"]|@import FirebaseDynamicLinks;)/gm, (m, row) => place(row, 'hand', WHY.objc));
  if (lang === 'js') {
    each(RN, (m) => { edit(m.index, m.index + m[0].length, m[1]); out.needs.add('rn'); });
    each(/(?<![\w.])firebase\.links\s*\(\s*\)/g, (m, row) => place(row, 'hand', WHY.oldRn));
  }
  if (!ADDRESS.test(text)) return out;
  const spots = lines.flatMap((l, i) => (ADDRESS.test(l) && !comment(i) ? [i] : []));
  each(/\/linkStats\b/g, (m, row) => place(row, 'hand', WHY.stats));
  if (!['js', 'py', 'php'].includes(lang)) { for (const i of spots) place(i, 'hand', WHY.language); return out; }
  const { has } = heldNames(lines, lang, ADDRESS);
  const made = lang === 'js' ? [...text.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*axios\.create\s*\(/g)].map((m) => esc(m[1])) : [];
  const CALLS = {
    js: [[/(?<![\w$.])((?:window\.|globalThis\.)?fetch)(\s*\()/g, () => 'dynamicLinkFetch', 'dynamicLinkFetch'],
      [new RegExp(`(?<![\\w$.])((?:this\\.)?(?:${['axios', ...made].join('|')})(?:\\s*\\.(?:post|request))?)(?:<[^()]*?>)?(\\s*\\()`, 'g'), (m) => `dynamicLinkAxios(${m[1]})`, 'dynamicLinkAxios']],
    py: [[/(?<![\w.])((?:self\.)?(?:requests|httpx|[\w.]*?(?:session|client|http)\w*)\.post)(\s*\()/gi, (m) => `dynamic_link_call(${m[1]})`, 'dynamic_link_call'],
      [/(?<![\w.])((?:urllib\.request\.|urllib2\.|request\.)?urlopen)(\s*\()/g, (m) => `dynamic_link_call(${m[1]})`, 'dynamic_link_call']],
    php: [[/(?<![\w$>:])(\\?file_get_contents)(\s*\()/g, () => 'dynamic_links_get_contents', 'php'], [/(?<![\w$>:])(\\?wp_(?:safe_)?remote_post)(\s*\()/g, () => 'dynamic_links_remote_post', 'php']],
  }[lang];
  let found = 0;
  for (const strict of [true, false]) {
    if (found) break;
    for (const [re, to, need] of CALLS) each(re, (m, row) => {
      const args = inside(text, m.index + m[0].length - 1);
      if (!args || !has(args.inner, row, strict)) return;
      if (/\b(await|async with)\s+$/.test(text.slice(starts[row], m.index)) && lang === 'py') return;   // aiohttp: by hand
      edit(m.index, m.index + m[0].length - m[2].length, to(m));
      out.needs.add(need);
      found += 1;
    });
  }
  // A long link put together for the old call: the stand-in takes the new address out of it.
  if (found) for (const row of out.long) out.rows.set(row, { state: 'patched', why: 'This stays: the stand-in takes the new address out of it.' });
  for (const i of spots) if (found) place(i, 'patched'); else place(i, 'hand', WHY.elsewhere);
  return out;
}

const FILES = { js: 'dynamic-links-adapter.mjs', py: 'dynamic_links_adapter.py', php: 'dynamic_links_adapter.php' };
/** The name of the stand-in file for code a person changes. */
export const fileFor = (lang, hand) => (!hand || hand.some((p) => p.why === WHY.elsewhere) ? FILES[lang] : undefined);
const TYPES = "\nexport namespace FirebaseDynamicLinksTypes {\n  export type DynamicLink = { url: string; minimumAppVersion: string | null; utmParameters: Record<string, string> };\n  export type DynamicLinkParameters = any;\n  export type ShortLinkType = 'SHORT' | 'UNGUESSABLE' | 'DEFAULT';\n  export type Module = any;\n}\n";
/** A stand-in as text. */
export function helperText(key, way = 'own', { domain = '', old = false, firebase = 'com.google.firebase.ktx.Firebase' } = {}) {
  let t = { cjs: HELPERS.js, ts: HELPERS.js, rnts: HELPERS.rn, ktxNew: HELPERS.ktx }[key] || HELPERS[key];
  if (key === 'cjs') t = `${t.replace(/^export /gm, '')}\nmodule.exports = { newLink, dynamicLink, dynamicLinkFetch, dynamicLinkAxios };\n`;
  if (key === 'ts') t = `// @ts-nocheck\n${t}`;
  if (key === 'rnts') t = `// @ts-nocheck\n${t}${TYPES}`;
  if (key === 'dart') t = t.replace('__ON_LINK__\n', old ? HELPERS.dartOld : HELPERS.dartNew);
  if (key === 'ktx' || key === 'ktxNew') t = t.replace('__KTX_PACKAGE__', `com.google.firebase.dynamiclinks${key === 'ktx' ? '.ktx' : ''}`).replace('__FIREBASE_OBJECT__', firebase);
  return t.replaceAll('__LINK_DOMAIN__', domain);
}

/**
 * files: [{ path, text }]; targets: Map(old address -> { to, state }); domain: the new link domain, or ''; only: write this one file.
 * -> the same shape as makePatch of public/scan/fix/engine.js
 */
export function makePatch(files, way = 'own', { targets = new Map(), domain = '', only } = {}) {
  if (!WAYS.includes(way)) throw new Error('unknown way');
  const out = { places: [], changed: [], added: [], notes: [], diff: '', draftDiff: '', langs: [] };
  const all = files.filter((f) => !LOCK.test(f.path) && !isExport(f)).map((f) => readFile(f, { targets, domain })).filter((x) => x.rows.size);
  for (const x of all) {
    const lines = x.f.text.split('\n');
    for (const [i, r] of [...x.rows].sort((a, b) => a[0] - b[0])) out.places.push({ path: x.f.path, line: i + 1, text: (lines[i] || '').trim().slice(0, 220), state: r.state, why: r.why });
  }
  const write = all.filter((x) => (x.edits.length || x.needs.size) && (!only || x.f.path === only));
  const imports = new Map();   // file -> the line to add
  const add = (path, key, run, name, options = {}) => { if (!out.added.some((a) => a.path === path)) out.added.push({ path, text: helperText(key, way, { domain, ...options }), run, name }); };
  const using = (need) => write.filter((x) => x.needs.has(need));
  const put = (x, text) => { const e = x.edits.find((y) => y.put === '' || y.put === "'" || y.put === '"'); return e && text(e); };

  // React Native and Dart: only the address in the import changes.
  const rn = using('rn');
  if (rn.length) {
    const dir = commonDir(rn.map((x) => dirOf(x.f.path)));
    const ts = rn.some((x) => isTs(x.f.path));
    add(join(dir, `dynamic-links-stand-in.${ts ? 'ts' : 'js'}`), ts ? 'rnts' : 'rn', true, 'React Native');
    for (const x of rn) for (const e of x.edits) if (e.put === "'" || e.put === '"') e.put = `${e.put}${relative(dirOf(x.f.path), join(dir, 'dynamic-links-stand-in'))}${e.put}`;
  }
  // One stand-in for each Dart package: its files may only import what lies in the same lib folder.
  const packages = new Map();
  for (const x of using('dart')) { const root = (/^(.*?\/)?lib\//.exec(x.f.path) || [''])[0].replace(/\/$/, '') || dirOf(x.f.path); packages.set(root, [...(packages.get(root) || []), x]); }
  for (const [root, some] of packages) {
    const path = join(root, 'dynamic_links_stand_in.dart');
    add(path, 'dart', false, 'Dart', { old: some.some((x) => /\bonLink\s*\(/.test(x.f.text)) });
    for (const x of some) put(x, (e) => { e.put = `'${relative(dirOf(x.f.path), path).replace(/^\.\//, '')}'`; });
  }
  const android = using('android');
  if (android.length) {
    const root = (x) => { const m = /^(.*?src\/\w+\/)(?:java|kotlin)\//.exec(x.f.path); return m ? `${m[1]}java` : 'app/src/main/java'; };
    // Once for the whole app: the same class in two modules stops the build.
    const roots = android.map(root);
    const r = [...new Set(roots)].sort((a, b) => roots.filter((x) => x === b).length - roots.filter((x) => x === a).length)[0];
    out.modules = new Set(roots).size;
    for (const c of ['DynamicLink', 'FirebaseDynamicLinks', 'PendingDynamicLinkData', 'ShortDynamicLink']) add(`${r}/com/google/firebase/dynamiclinks/${c}.java`, c, false, 'Java');
    for (const k of ['ktx', 'ktxNew']) for (const x of using(k)) add(`${r}/com/google/firebase/dynamiclinks/${k === 'ktx' ? 'ktx/' : ''}FirebaseDynamicLinksKtx.kt`, k, false, 'Kotlin', { firebase: /import\s+com\.google\.firebase\.Firebase\b/.test(x.f.text) ? 'com.google.firebase.Firebase' : 'com.google.firebase.ktx.Firebase' });
  }
  const swift = using('swift');
  if (swift.length) add(join(commonDir(swift.map((x) => dirOf(x.f.path))), 'DynamicLinksStandIn.swift'), 'swift', false, 'Swift');
  // Servers: a stand-in and one import line.
  const server = write.filter((x) => x.lang === 'js' && (x.needs.has('dynamicLinkFetch') || x.needs.has('dynamicLinkAxios')));
  for (const [kind, test] of [['ts', (x) => isTs(x.f.path)], ['cjs', (x) => !isTs(x.f.path) && isCjs(x.f)], ['js', (x) => !isTs(x.f.path) && !isCjs(x.f)]]) {
    const some = server.filter(test);
    if (!some.length) continue;
    const path = join(commonDir(some.map((x) => dirOf(x.f.path))), FILES.js.replace(/mjs$/, { ts: 'ts', cjs: 'cjs', js: 'mjs' }[kind]));
    add(path, kind, true, 'JavaScript');
    for (const x of some) {
      const list = [...x.needs].filter((n) => /^dynamicLink/.test(n)).sort().join(', ');
      const from = relative(dirOf(x.f.path), kind === 'ts' ? path.replace(/\.ts$/, '') : path);
      imports.set(x, kind === 'cjs' ? `const { ${list} } = require('${from}');` : `import { ${list} } from '${from}';`);
    }
  }
  const paths = new Set(files.map((f) => f.path));
  for (const x of using('dynamic_link_call')) {
    const dir = dirOf(x.f.path);
    add(join(dir, FILES.py), 'py', true, 'Python');
    imports.set(x, `from ${paths.has(join(dir, '__init__.py')) ? '.' : ''}dynamic_links_adapter import dynamic_link_call`);
  }
  const php = using('php');
  if (php.length) {
    const path = join(commonDir(php.map((x) => dirOf(x.f.path))), FILES.php);
    add(path, 'php', true, 'PHP');
    for (const x of php) imports.set(x, `require_once __DIR__ . '/${relative(dirOf(x.f.path), path).replace(/^\.\//, '')}';`);
  }

  for (const x of write.filter((y) => y.edits.length)) {
    const { text, path } = x.f;
    const lines = text.split('\n');
    let next = '';
    let from = 0;
    for (const e of x.edits.sort((a, b) => a.at - b.at)) { next += text.slice(from, e.at) + e.put; from = e.end; }
    const after = (next + text.slice(from)).split('\n');   // no edit adds or removes a line
    const rows = new Map();
    lines.forEach((l, i) => { if (after[i] !== l) rows.set(i, after[i]); });
    const more = [];
    const line = imports.get(x);
    if (line) { const cr = lines[0].endsWith('\r') ? '\r' : ''; const at = importRow(lines, x.lang); more.push(at === -1 ? { before: 0, text: `<?php ${line} ?>${cr}` } : { before: at, text: line + cr }); }
    out.changed.push({ path, lang: x.lang || 'text', name: NAMES[x.lang] || 'settings and text', imported: line || '', rows: [...rows].map(([i, t]) => ({ line: i + 1, before: lines[i].trim(), after: t.trim() })) });
    out[x.draft ? 'draftDiff' : 'diff'] += diffOf(path, text, rows, more);
  }
  for (const a of out.added) out[a.run ? 'diff' : 'draftDiff'] += newFileDiff(a.path, a.text);
  // Kotlin and Java files stay as they are; the stand-in beside them is the change.
  if (!out.changed.length && out.added.length) out.changed.push({ path: out.added[0].path, lang: 'java', name: `${out.added.length} new files`, imported: '', rows: [] });
  out.langs = [...new Set(write.map((x) => x.lang).filter(Boolean))];
  out.needs = [...new Set(write.flatMap((x) => [...x.needs]))];
  return out;
}
