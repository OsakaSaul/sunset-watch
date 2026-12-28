// Row 7292: scriptsold.com/google-custom-search. Code and files are read in this page; a repository is read from its host;
// a website goes through our website scan (only its address is sent).
import { callApi } from '/scan/lib/api.js';
import { readInput } from '/scan/read-input.js';
import { parseRepoUrl, projectTarget, readRepo, repoLabel } from '/scan/repo.js';
import { guessLang, nameFor } from '/google-custom-search/patch.js';
import { boxView, changeView, el, loadRegistry, patchOf, placeList, summary, track, wayPicker } from '/google-custom-search/view.js';

const $ = (id) => document.getElementById(id);
const EXAMPLE = `import requests

def search(words, key, engine):
    url = "https://www.googleapis.com/customsearch/v1"
    answer = requests.get(url, params={"key": key, "cx": engine, "q": words, "num": 5})
    answer.raise_for_status()
    return [(item["title"], item["link"]) for item in answer.json().get("items", [])]
`;
let price = null;
let example = false;
const count = (kind, step, t0) => { callApi(window, 'POST', '/scan/api/start', { from: '/google-custom-search/', kind, step, ...(t0 ? { seconds: (Date.now() - t0) / 1000 } : {}) }); };

// From January 1 (midnight in California) the page speaks of the past.
const PAST = Date.now() >= Date.UTC(2027, 0, 1, 8);
if (PAST) {
  $('top-h').textContent = 'Your Google search stopped on January 1. Here is the line and the change.';
  $('lede').textContent = 'Google switched off the Custom Search JSON API on January 1, 2027. Paste your code, a public repository or a website: you see the exact line, and a finished change to copy.';
}

function status(text, bad = false) { const s = $('status'); s.hidden = !text; s.textContent = text; s.className = bad ? 'err' : 'muted'; }
function show(...nodes) { const o = $('out'); o.replaceChildren(...nodes); o.hidden = false; }

// The whole job in one payment: only shown when the payment step is on and the price could be read.
function offer(r, repo, way) {
  if (!price || way === 'box' || !r.changed.length || example) return null;
  const b = el('button', { type: 'button', class: 'btn', title: `One payment of ${price}, on the Stripe payment page. No renewal.`, 'aria-label': `Get the whole fix for ${price}: opens the Stripe payment page` }, `Get the whole fix, ${price}`);
  const msg = el('p', { role: 'status' });
  b.addEventListener('click', async () => {
    b.disabled = true;
    track('fix_checkout', { way });
    const a = await callApi(window, 'POST', '/google-custom-search/api/checkout', { way, target: repo ? projectTarget(repo) : '' });
    if (a.ok && a.data.url) { window.location.href = a.data.url; return; }
    b.disabled = false;
    msg.textContent = a.error || 'The payment page could not be opened. Try again in a minute.';
  });
  const files = new Set(r.places.map((p) => p.path)).size;
  return el('div', { class: 'buy' }, el('h3', {}, 'The whole job in one go'),
    el('p', {}, `One payment, no renewal. ${files > 1 ? `All ${files} files` : 'Every file'} of the repository, also a private one from your own computer:`),
    el('ul', {}, el('li', {}, 'every place, and one patch file for all of them'), el('li', {}, 'a list of what to test'), el('li', {}, 'a note for your customer or your boss'), el('li', {}, 'a year of Pro: we watch everything else you use and write before it ends')),
    b, msg, el('p', { class: 'muted small' }, `Lines marked "Needs you" are listed with the reason, but their change is yours to write.${r.draftDiff ? ' Go and C# changes are not compiled by us.' : ''} No refunds.`));
}

function draw(files, repo) {
  let way = 'brave';
  const first = patchOf(files, way);
  if (!first.places.length) {
    show(el('h2', {}, 'No call to Google\'s Custom Search here'), el('p', {}, repo
      ? `We read ${repo.code.length} code files of ${repoLabel(repo)}${repo.skipped && repo.skipped.over ? ` and left out ${repo.skipped.over} more` : ''}. None of them calls it.`
      : 'Nothing in this code calls it. Paste the part with googleapis.com/customsearch, or give the whole repository.'),
    el('p', {}, el('a', { href: repo ? `/scan/?repo=${encodeURIComponent(projectTarget(repo))}` : '/scan/', title: 'Check for everything else that is ending' }, 'Check for everything else that is ending')));
    return 0;
  }
  const single = first.changed.length ? first.changed[0].path : null;
  const several = first.changed.length > 1;
  const change = el('div', {});
  const pay = el('div', {});
  const fill = () => {
    if (way === 'box') change.replaceChildren(boxView(files));
    else if (single) change.replaceChildren(...(several ? [el('p', {}, `Here is the finished change for ${single}. The other ${first.changed.length - 1 === 1 ? 'file works' : `${first.changed.length - 1} files work`} the same way.`)] : []), changeView(patchOf(files, way, several ? single : undefined), way));
    else change.replaceChildren(el('p', {}, 'No line here can be changed by a patch. The reason stands at each line above.'), changeView(patchOf(files, way), way));
    const o = offer(first, repo, way);
    pay.replaceChildren(...(o ? [o] : []));
  };
  fill();
  show(el('h2', { id: 'found', tabindex: '-1' }, summary(first)), el('p', {}, `${first.places.length === 1 ? 'It' : 'They'} ${PAST ? 'stopped' : first.places.length === 1 ? 'stops' : 'stop'} getting results on January 1, 2027.`), placeList(first.places, repo),
    wayPicker(way, (v) => { way = v; track('fix_way', { way: v }); fill(); }), el('h2', {}, 'The finished change'), change, pay);
  return first.places.length;
}

async function website(address) {
  const r = await callApi(window, 'POST', '/scan/api/site', { url: address });
  if (!r.ok) throw new Error(r.error);
  const res = r.data.result;
  const calls = (res.calls || []).filter((c) => c.id === 'google-custom-search');
  if (!calls.length) {
    show(el('h2', {}, `No call to Google's Custom Search in the scripts of ${res.domain}`), el('p', {}, 'We read the page and its own scripts. What runs on the server cannot be seen from outside: paste that code or its repository above.'));
    return 0;
  }
  const ul = el('ul', { class: 'places' });
  for (const c of calls) ul.append(el('li', {}, el('span', { class: 'where' }, c.seen), ' Needs you', el('p', { class: 'why' }, 'This call runs in the visitor\'s browser, so its key is readable by everyone. If it only fills a search box, use the box below. Otherwise move the call to your server and paste that code here.')));
  show(el('h2', { id: 'found', tabindex: '-1' }, `${res.domain} calls Google's Custom Search`), el('p', {}, `This ${PAST ? 'stopped' : 'stops'} getting results on January 1, 2027.`), ul, el('h2', {}, 'The search box'), boxView([]));
  return calls.length;
}

let running = false;
async function run(job, kind) {
  if (running) return;
  running = true;
  $('go').disabled = true;
  $('out').hidden = true;
  example = kind === 'example';
  const t0 = Date.now();
  count(kind, 'started');
  try {
    await loadRegistry();
    const n = await job();
    status('');
    count(kind, 'finished', t0);
    track('try_box_result', { outcome: n ? 'found' : 'none', kind });
    const h = $('found');
    if (h) { h.focus({ preventScroll: true }); h.scrollIntoView({ block: 'start' }); }
  } catch (e) {
    status(e.message || 'That did not work. Try again in a minute.', true);
    count(kind, 'failed', t0);
  } finally { running = false; $('go').disabled = false; }
}

const box = $('box');
box.addEventListener('input', () => {
  const r = readInput(box.value);
  const line = $('read-as');
  line.hidden = r.kind === 'empty';
  line.textContent = { repository: 'Reading this as a public repository.', website: 'Reading this as a website.', code: 'Reading this as code.' }[r.kind] || '';
});
const asCode = (text) => run(async () => draw([{ path: nameFor(guessLang(text)), text }], null), 'code');
$('f').addEventListener('submit', (e) => {
  e.preventDefault();
  const r = readInput(box.value);
  if (r.kind === 'empty') { status('Paste some code, a repository address or a website first.', true); box.focus(); return; }
  if (r.kind === 'code') { asCode(box.value); return; }
  if (r.kind === 'website') { status('Reading the page and its scripts (up to 30 seconds)...'); run(() => website(r.value), 'website'); return; }
  const target = parseRepoUrl(r.value);
  if (!target) { status('That is not a repository address we can read.', true); return; }
  run(async () => { const repo = await readRepo(window, target, status); return draw([...repo.code, ...repo.manifests], repo); }, 'repository');
});
$('try').addEventListener('click', () => { box.value = EXAMPLE; box.dispatchEvent(new Event('input')); run(async () => draw([{ path: 'search.py', text: EXAMPLE }], null), 'example'); });
$('files').addEventListener('change', async (e) => {
  const list = [...e.target.files].filter((f) => f.size <= 2e6).slice(0, 200);
  $('chosen').textContent = `${list.length} file${list.length === 1 ? '' : 's'} chosen`;
  const files = await Promise.all(list.map(async (f) => ({ path: f.name, text: await f.text() })));
  if (files.length) run(async () => draw(files, null), 'code');
});
callApi(window, 'GET', '/google-custom-search/api/price').then((r) => { if (r.ok && r.data && r.data.price) price = r.data.price; });
// A link can bring the address along: /google-custom-search/?repo=owner/name
const given = new URLSearchParams(window.location.search).get('repo');
if (given && parseRepoUrl(given)) { box.value = given; box.dispatchEvent(new Event('input')); $('f').requestSubmit(); }
