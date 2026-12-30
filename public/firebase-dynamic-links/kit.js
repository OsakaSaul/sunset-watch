// Row 7308: the words that go with the change for Firebase Dynamic Links: steps, test list, note, and what a person does. Pure (tested).
export const ENDS = Date.UTC(2027, 0, 11, 8);   // midnight in California; Google says the errors begin that day and reach everybody step by step
export const FAQ = 'https://firebase.google.com/support/dynamic-links-faq';
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const app = (r) => ['dart', 'android', 'swift', 'rn'].some((n) => r.needs && r.needs.includes(n));
const need = (r, n) => Boolean(r.needs && r.needs.includes(n));

export const wayOk = () => 'own';
export const wayName = () => 'links on your own domain';
export const settings = () => [];

export function steps(way, r) {
  const list = [];
  if (r.diff) list.push('Save the first patch as fix.patch in the top folder of the project, then run: git apply fix.patch');
  if (r.draftDiff) list.push('Save the app patch as fix-draft.patch, then run: git apply fix-draft.patch');
  if (need(r, 'dart')) list.push('Run: flutter pub get. In AndroidManifest.xml set the meta-data flutter_deeplinking_enabled to false, and in Info.plist FlutterDeepLinkingEnabled to NO: two listeners for the same link get in each other\'s way.');
  if (r.modules > 1) list.push(`Kotlin and Java files in ${r.modules} modules use the library. The stand-in is written once: move it to a module that all of them depend on.`);
  if (need(r, 'swift')) list.push('Take DynamicLinksStandIn.swift into the app target in Xcode, and take the FirebaseDynamicLinks package product out if you use Swift Package Manager.');
  if (need(r, 'rn')) list.push('Run: npm uninstall @react-native-firebase/dynamic-links, then pod install in the ios folder.');
  if (app(r)) list.push('Put the two association files on your link domain first, then publish the new app version. An old version of the app cannot open the new addresses.');
  else if (r.added.length) list.push('Make one link and open it.');
  else list.push('Click each changed link once.');
  return list;
}

export function tests(r) {
  const list = [];
  if (r.changed.some((c) => c.lang === 'text') || r.places.some((p) => /page\.link/i.test(p.text))) list.push(['Every replaced link', 'Click it. It opens the page the old one opened.']);
  if (need(r, 'dynamicLinkFetch') || need(r, 'dynamicLinkAxios') || need(r, 'dynamic_link_call') || need(r, 'php')) list.push(['A new link', 'Make one the way your users do, for example an invitation. It opens the right page.'], ['Its length', 'It is as long as the page\'s own address. Check the places where room is short: text messages, printed codes.']);
  if (app(r)) list.push(['App installed, app closed', 'Tap a new link in a mail. The app opens on the right screen.'], ['App installed, app open', 'Tap another link. The app changes to that screen once, not twice.'],
    ['App not installed', 'Tap the link. An Android phone comes to Google Play, an iPhone to the App Store.'], ['On a computer', 'Open the link. The website shows the same page.'],
    ['The files on the domain', 'Open /.well-known/assetlinks.json and /.well-known/apple-app-site-association in a browser. Both show text, without a redirect.'], ['Other links of the app', 'Payment returns, sign-in and notifications still open the app.']);
  if (r.places.some((p) => /sign-in by email/.test(p.why || ''))) list.push(['Sign-in by email', 'Ask for a sign-in mail and open it on a phone. The app signs you in.']);
  const files = r.changed.map((c) => c.path);
  if (files.length > 1) list.push(['Every changed file', `Look at each once: ${files.slice(0, 30).join(', ')}${files.length > 30 ? ` and ${files.length - 30} more` : ''}.`]);
  return list;
}

export const endsLine = (r, now = Date.now()) => (now >= ENDS
  ? 'The service ended on January 11, 2027. A clicked link shows "not found" (HTTP 404), and no new links are made.'
  : 'On January 11, 2027 every one of these links starts to answer "not found" (HTTP 404), and no new ones are made.');

export function note(r, way, { what = '', now = Date.now() } = {}) {
  const hand = r.places.filter((p) => p.state === 'hand').length;
  const files = new Set(r.places.map((p) => p.path)).size;
  const written = r.places.length - hand;
  const who = what || 'Our project';
  return [
    `Google ${now >= ENDS ? 'has switched off' : 'switches off'} the link service ${what || 'our project'} uses`, '',
    `${who} uses Firebase Dynamic Links. ${endsLine(r, now)} This also goes for links on a domain of our own, and for links we have already sent or printed. Google's notice: ${FAQ}`, '',
    `We found ${many(r.places.length, 'place')} in ${many(files, 'file')}. ${written ? `A change is written for ${written} of them.` : ''}${hand ? ` ${many(hand, 'place needs', 'places need')} a person.` : ''}`.trim(), '',
    ...(app(r) ? ['The new links are ordinary addresses on our own domain. They open the app when it is installed; without the app they lead to the store or the website. One thing has no full replacement: after a first installation the app starts on its first screen, not on the page of the link.', '', 'A new version of the app has to be published. People with the old version cannot open the new links in the app until they update.', ''] : ['The new links are ordinary addresses. They are longer than the old ones, and nobody counts their clicks any more.', '']),
    'Links in old mails, posts and printed codes on page.link cannot be saved: that domain belongs to Google. We replace the ones we can reach.', '',
    'We test the change before it goes live.',
  ].join('\n');
}

/** For the lines a person changes. */
export function byHand(way, hand) {
  if (!hand.some((p) => /firebasedynamiclinks|DynamicLink|link=/i.test(p.text))) return [];
  return [{ name: 'your own domain', request: 'Before:  POST https://firebasedynamiclinks.googleapis.com/v1/shortLinks  {"dynamicLinkInfo": {"link": "https://example.com/invite?code=1", ...}}\nNow:     no request. The new link is https://example.com/invite?code=1',
    params: [['link', 'the new link itself, on a domain that carries the two association files'], ['domainUriPrefix', 'not there any more'], ['apn, ibi, isi, ofl', 'in open.html, the page for people without the app'], ['st, sd, si', 'og:title, og:description and og:image on the page itself'], ['utm_source and the others', 'stay at the end of the link']],
    answer: [['shortLink', 'the new link; ask a link service if it must be short'], ['previewLink', 'the same address'], ['linkEventStats', 'nothing counts any more']] }];
}
