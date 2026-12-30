// Row 7308: what the Firebase Dynamic Links page says and does; the page around it is shared (public/scan/fix).
import { callApi } from '/scan/lib/api.js';
import { copyButton, el, save } from '/scan/fix/view.js';
import { fileFor, guessLang, helperText, makePatch, nameFor } from '/firebase-dynamic-links/patch.js';
import { appFiles, appLines, guessForm, readForm } from '/firebase-dynamic-links/files.js';
import { isExport, linkTable, linksIn, redirectsFor, safeAddress, tableText, targetsOf } from '/firebase-dynamic-links/links.js';
import { byHand, ENDS, endsLine, note, settings, steps, tests, wayName, wayOk } from '/firebase-dynamic-links/kit.js';

const EXAMPLE = `import dynamicLinks from '@react-native-firebase/dynamic-links';

export async function inviteLink(code) {
  return dynamicLinks().buildShortLink({
    link: 'https://shop.example.com/invite?code=' + code,
    domainUriPrefix: 'https://exampleshop.page.link',
    android: { packageName: 'com.example.shop' },
    ios: { bundleId: 'com.example.shop', appStoreId: '123456789' },
  });
}

export function onInvite(open) {
  dynamicLinks().getInitialLink().then((link) => link && open(link.url));
  return dynamicLinks().onLink((link) => open(link.url));
}
`;
const PAST = Date.now() >= ENDS;
const ASK = 20;        // links in one question to our server
const MOST = 200;      // links looked up for one visitor
let known = new Map();
let typed = null;

async function lookUp(files, status) {
  known = new Map();
  typed = null;
  const have = targetsOf(files);
  const ids = [...new Set(files.filter((f) => !isExport(f)).flatMap((f) => linksIn(f.text)).filter((x) => x.kind === 'short').map((x) => x.id))].filter((id) => !have.has(id)).slice(0, MOST);
  for (let i = 0; i < ids.length; i += ASK) {
    status(`Looking where ${ids.length === 1 ? 'the link leads' : `the ${ids.length} links lead`}...`);
    const r = await callApi(window, 'POST', '/firebase-dynamic-links/api/resolve', { links: ids.slice(i, i + ASK) });
    if (!r.ok) break;   // the table says "not read" for the rest
    for (const x of r.data.links) known.set(x.link, { to: x.to, state: x.state });
  }
}
const options = (files) => ({ targets: targetsOf(files, known), domain: typed ? typed.domain : '' });

const STATE = { gone: 'Already answers "not found"', store: 'Leads to an app store', unknown: 'Not read' };
function tableView(files) {
  const rows = linkTable(files, targetsOf(files, known));
  if (!rows.length) return null;
  const body = rows.slice(0, 300).map((r) => el('tr', {}, el('td', { 'data-l': 'Old link' }, el('code', {}, r.old)), el('td', { 'data-l': 'New address' }, r.to ? el('code', {}, safeAddress(r.to)) : STATE[r.state] || STATE.unknown), el('td', { 'data-l': 'Where it stands' }, r.places.length ? r.places.slice(0, 6).join('; ') + (r.places.length > 6 ? ` and ${r.places.length - 6} more` : '') : 'In your export only: mails, posts, printed codes')));
  const own = redirectsFor(rows);
  const open = rows.filter((r) => !r.to).length;
  return el('div', {}, el('h2', {}, `Links to replace (${rows.length})`),
    el('div', { class: 'acts' }, copyButton(() => tableText(rows), 'Copy the table', 'old link, new address and place, ready for a spreadsheet')),
    el('div', { class: 'table-wrap links' }, el('table', { class: 'answers' }, el('thead', {}, el('tr', {}, ...['Old link', 'New address', 'Where it stands'].map((t) => el('th', { scope: 'col' }, t)))), el('tbody', {}, ...body))),
    rows.length > 300 ? el('p', { class: 'muted' }, `The page shows 300; the copied table has all ${rows.length}.`) : null,
    open ? el('p', {}, `${open === 1 ? 'One link has' : `${open} links have`} no new address here. Google's export has the target of every link you made: see "Get your list from Google" below.`) : null,
    own ? el('div', {}, el('h3', {}, 'Links on your own domain can go on'), el('p', {}, 'Links that people already have, on a domain of yours, keep working if your own hosting answers them. For Firebase Hosting, add this to firebase.json before January 11:'), el('div', { class: 'acts' }, copyButton(() => own, 'Copy the redirects', 'one redirect for each link, for firebase.json')), el('pre', { class: 'patch' }, own)) : null);
}

const FIELDS = [
  ['domain', 'New link domain', 'links.example.com', 'A domain of your own for the new links. your-project.web.app from Firebase Hosting is free.'],
  ['website', 'Website for people without the app', 'https://www.example.com', 'Where a link leads on a computer. The path of the link is kept.'],
  ['pkg', 'Android package name', 'com.example.app', 'applicationId in app/build.gradle'],
  ['prints', 'Android SHA-256 fingerprint', '14:6D:E9:83:C5:73:...', 'Play Console, App integrity, App signing. Several: with a space between them.'],
  ['team', 'Apple Team ID', 'ABCDE12345', 'developer.apple.com, Membership details: ten letters and digits.'],
  ['bundle', 'Apple bundle ID', 'com.example.app', 'Xcode, target, General'],
  ['store', 'App Store address or number', '123456789', 'The digits after "id" in the address of your app in the App Store.'],
];
/** The box that writes the files for the domain. redraw: writes the change again when the domain is there. */
function filesView(files, redraw) {
  const guess = guessForm(files);
  const inputs = {};
  const errors = {};
  const out = el('div', { 'aria-live': 'polite' });
  const form = el('form', { class: 'app-form', novalidate: true });
  for (const [k, label, hint, tip] of FIELDS) {
    const i = el('input', { type: 'text', id: `f-${k}`, placeholder: hint, title: tip, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': `f-${k}-n` });
    i.value = guess[k] || '';
    inputs[k] = i;
    errors[k] = el('span', { class: 'muted small', id: `f-${k}-n` }, tip);
    form.append(el('div', {}, el('label', { for: `f-${k}`, class: 'field-label' }, label), i, errors[k]));
  }
  form.append(el('div', { class: 'go' }, el('button', { type: 'submit', class: 'btn', title: 'Write the files from what is filled in. Nothing is sent.', 'aria-label': 'Write the files for the new link domain' }, 'Write the files')));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = readForm(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value])));
    for (const [k, , , tip] of FIELDS) { errors[k].textContent = v.wrong[k] || tip; errors[k].className = v.wrong[k] ? 'err small' : 'muted small'; inputs[k].setAttribute('aria-invalid', v.wrong[k] ? 'true' : 'false'); }
    const bad = FIELDS.find(([k]) => v.wrong[k]);
    if (bad) { inputs[bad[0]].focus(); return; }
    typed = v;
    const list = appFiles(v);
    const lines = appLines(v);
    out.replaceChildren(...(list.length || lines.length ? [] : [el('p', { class: 'err' }, 'Fill in the domain and at least one app or the website.')]),
      ...list.map((x) => { const b = el('button', { type: 'button', class: 'btn-quiet', title: `Save ${x.name}`, 'aria-label': `Download ${x.name}` }, `Download ${x.name}`); b.addEventListener('click', () => save(x.name, x.text, x.type)); return el('div', { class: 'change' }, el('h3', {}, x.put), el('p', {}, x.why), el('div', { class: 'acts' }, copyButton(() => x.text, 'Copy', `the text of ${x.name}`), b), el('pre', { class: 'patch', tabindex: '0', 'aria-label': x.put }, x.text)); }),
      ...lines.map((x) => el('div', { class: 'change' }, el('h3', {}, x.name), el('div', { class: 'acts' }, copyButton(() => x.text, 'Copy', x.name)), el('pre', { class: 'patch' }, x.text))),
      ...(v.domain ? [el('p', {}, `The new domain ${v.domain} is now in the finished change too.`)] : []));
    redraw();
  });
  return el('div', {}, el('h2', { id: 'files-h' }, 'The files for your new domain'), el('p', {}, 'Phones open an address in the app only when two small files on that domain allow it. A third page takes the people without the app to the store or the website. Fill in what you have; it stays in this page.'), form, out);
}

export const S = {
  path: '/firebase-dynamic-links', ids: ['firebase-dynamic-links'], near: /dynamic.?link|page\.link/i, what: 'Firebase Dynamic Links',
  makePatch: (files, way, { only } = {}) => makePatch(files, way, { ...options(files), only }),
  fileFor, guessLang, nameFor, settings, steps, tests, note, wayName, wayOk, byHand,
  helperText: (key, way) => helperText(key, way, { domain: typed ? typed.domain : '' }),
  more: /(^|\/)(AndroidManifest\.xml|firebase\.json|Podfile|Package\.swift|Info\.plist|[^/]+\.(entitlements|plist|gradle|mdx?|txt|rst|csv|m|mm|h|gs))$/i,
  first: /dynamic.?link|deep.?link|invite|share|manifest|entitle|firebase\.json|podfile|appdelegate|mainactivity/i,
  prepare: lookUp,
  asCode: (address) => /^(https?:\/\/)?[a-z0-9-]+\.page\.link([/?#]|$)/i.test(address),
  alone: (files) => { const t = tableView(files); return t ? [el('h2', { id: 'found', tabindex: '-1' }, 'Your links and where they lead'), t] : null; },
  // A list of links alone needs the table, not the files for an app.
  extra: (files, redraw) => [tableView(files), files.length === 1 && files[0].path === 'links.txt' && linksIn(files[0].text).every((x) => x.kind === 'short' || x.kind === 'long') ? null : filesView(files, redraw)].filter(Boolean),
  start: () => 'own',
  special: () => null,
  example: { path: 'src/links.js', text: EXAMPLE },
  nothing: 'Nothing in this text uses Firebase Dynamic Links. Paste the part with page.link, dynamicLinks or firebasedynamiclinks.googleapis.com, or give the whole repository.',
  inPage: 'This stands in the page\'s own scripts. Paste the page\'s source or its repository above to get every link with its new address.',
  afterSite: () => [],
  draftLead: 'The app part (Dart, Kotlin, Java, Swift): written to the library\'s description, not compiled by us. Build before you publish it:',
  draftWarning: ' The app part is not compiled by us.',
  ends: (r) => endsLine(r),
  words: ($) => {
    if (!PAST) return;
    $('top-h').textContent = 'Firebase Dynamic Links stopped on January 11. Here is every link and what replaces it.';
    $('lede').textContent = 'Google switched off Firebase Dynamic Links on January 11, 2027. Paste your code, a public repository or a link: you see every place that breaks, and a finished change to copy.';
  },
  questions: () => [],
};
