// Row 7308: writes the files a link domain needs, from what the visitor types: assetlinks.json (Android), apple-app-site-association
// (Apple), the page for people without the app, and the piece of firebase.json. Pure (tested).
import { HELPERS } from './helpers.js';

const host = (v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
/** What was typed, cleaned. wrong: what cannot be right, by field. */
export function readForm(f = {}) {
  const v = {
    domain: host(f.domain), website: String(f.website || '').trim().replace(/\/+$/, ''), pkg: String(f.pkg || '').trim(),
    prints: String(f.prints || '').split(/[\s,;]+/).map((x) => x.toUpperCase().replace(/^SHA-?256:?/, '')).filter(Boolean), team: String(f.team || '').trim().toUpperCase(),
    bundle: String(f.bundle || '').trim(), store: (/(\d{6,12})/.exec(String(f.store || '')) || [])[1] || String(f.store || '').trim(),
  };
  v.prints = v.prints.map((x) => (/^[0-9A-F]{64}$/.test(x) ? x.match(/../g).join(':') : x));
  if (v.website && !/^https?:\/\//i.test(v.website)) v.website = `https://${v.website}`;
  const wrong = {};
  if (v.domain && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(v.domain)) wrong.domain = 'That is not a domain. It looks like links.example.com';
  else if (/(^|\.)page\.link$/.test(v.domain)) wrong.domain = 'page.link ends for everybody. Take a domain of your own; your-project.web.app is a free one.';
  if (v.website && !/^https?:\/\/[\w.-]+\.[a-z]{2,}(:\d+)?(\/[^\s"'<>\\]*)?$/i.test(v.website)) wrong.website = 'That is not a web address.';
  if (v.pkg && !/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(v.pkg)) wrong.pkg = 'A package name looks like com.example.app';
  if (v.prints.some((x) => !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x))) wrong.prints = 'A SHA-256 fingerprint has 32 pairs with colons between them. A shorter one is the SHA-1.';
  if (v.team && !/^[A-Z0-9]{10}$/.test(v.team)) wrong.team = 'A Team ID has ten letters and digits.';
  if (v.bundle && !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(v.bundle)) wrong.bundle = 'A bundle ID looks like com.example.app';
  if (v.store && !/^\d{6,12}$/.test(v.store)) wrong.store = 'The digits after "id" in the App Store address.';
  for (const k of Object.keys(wrong)) v[k] = k === 'prints' ? [] : '';
  return { ...v, wrong };
}

/** What the project itself says, to fill the form. */
export function guessForm(files) {
  const all = (...res) => { for (const re of res) for (const f of files) { const m = re.exec(f.text); if (m && !/[${]/.test(m[1])) return m[1]; } return ''; };
  return {
    pkg: all(/\bapplicationId\s*=?\s*["']([\w.]+)["']/, /[?&](?:amp;)?apn=([\w.]+)/, /\b(?:packageName|androidPackageName)['"]?\s*[:=]\s*['"]([A-Za-z]\w*(?:\.\w+)+)['"]/, /AndroidParameters\.Builder\(\s*"([\w.]+)"/),
    bundle: all(/[?&](?:amp;)?ibi=([\w.-]+)/, /\b(?:bundleId|bundleID|iosBundleId)['"]?\s*[:=]\s*['"]([\w-]+(?:\.[\w-]+)+)['"]/, /IosParameters\.Builder\(\s*"([\w.-]+)"/),
    store: all(/[?&](?:amp;)?isi=(\d{6,12})/, /\b(?:appStoreId|appStoreID|iosAppStoreId)['"]?\s*[:=]\s*['"](\d{6,12})['"]/, /setAppStoreId\(\s*"(\d{6,12})"/),
  };
}

const json = (x) => `${JSON.stringify(x, null, 2)}\n`;
/** -> [{ name, put, text, type, why }]: the files that can be written with what is known. v: readForm's answer. */
export function appFiles(v) {
  const out = [];
  const has = (n) => out.some((x) => x.name === n);
  if (v.pkg && v.prints.length) out.push({ name: 'assetlinks.json', put: '.well-known/assetlinks.json', type: 'application/json', why: 'Android looks here to see whether your app may open these addresses.',
    text: json([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: v.pkg, sha256_cert_fingerprints: v.prints } }]) });
  if (v.team && v.bundle) out.push({ name: 'apple-app-site-association', put: '.well-known/apple-app-site-association', type: 'application/json', why: 'iPhones and iPads look here. The file name has no ending.',
    text: json({ applinks: { apps: [], details: [{ appID: `${v.team}.${v.bundle}`, paths: ['NOT /_/*', '/*'] }] } }) });
  if (v.website || v.pkg || v.store) out.push({ name: 'open.html', put: 'open.html', type: 'text/html', why: 'For people without the app: phones go to the store, everybody else to the same path on the website.',
    text: HELPERS.open.replace('__ANDROID_PACKAGE__', v.pkg).replace('__APP_STORE_ID__', v.store).replace('__WEBSITE__', v.website) });
  if (out.length) out.push({ name: 'firebase.json', put: 'firebase.json', type: 'application/json', why: 'For Firebase Hosting, in the top folder of the project; the other files lie in "public". If you have this file already, take over the headers and rewrites.',
    text: json({ hosting: { public: 'public', appAssociation: 'NONE',
      ...(has('assetlinks.json') || has('apple-app-site-association') ? { headers: ['assetlinks.json', 'apple-app-site-association'].filter(has).map((n) => ({ source: `/.well-known/${n}`, headers: [{ key: 'Content-Type', value: 'application/json' }] })) } : {}),
      ...(has('open.html') ? { rewrites: [{ source: '**', destination: '/open.html' }] } : {}) } }) });
  return out;
}

/** The lines the two apps need to say that these addresses are theirs. */
export function appLines(v) {
  if (!v.domain) return [];
  return [
    { name: 'AndroidManifest.xml, inside the main activity', text: `<intent-filter android:autoVerify="true">\n    <action android:name="android.intent.action.VIEW" />\n    <category android:name="android.intent.category.DEFAULT" />\n    <category android:name="android.intent.category.BROWSABLE" />\n    <data android:scheme="https" android:host="${v.domain}" />\n</intent-filter>` },
    { name: 'Xcode, Signing & Capabilities, Associated Domains', text: `applinks:${v.domain}` },
  ];
}
