// Rows 7292 and 7306: the free page of a service that ends (such as scriptsold.com/google-custom-search). Code and
// files are read in this page; a repository is read from its host; a website goes through our website scan (only its address is sent).
import { callApi } from '/scan/lib/api.js';
import { readInput } from '/scan/read-input.js';
import { parseRepoUrl, projectTarget, readRepo, repoLabel } from '/scan/repo.js';
import { changeView, el, loadRegistry, patchOf, placeList, summary, track, wayPicker } from '/scan/fix/view.js';

/** S: what the page of one service says and does (its view.js). */
export function startPage(S) {
  const $ = (id) => document.getElementById(id);
  let price = null;
  let example = false;
  const count = (kind, step, t0) => { callApi(window, 'POST', '/scan/api/start', { from: `${S.path}/`, kind, step, ...(t0 ? { seconds: (Date.now() - t0) / 1000 } : {}) }); };

  S.words($);

  function status(text, bad = false) { const s = $('status'); s.hidden = !text; s.textContent = text; s.className = bad ? 'err' : 'muted'; }
  function show(...nodes) { const o = $('out'); o.replaceChildren(...nodes); o.hidden = false; }

  // The whole job in one payment: only shown when the payment step is on and the price could be read.
  function offer(r, repo, way) {
    if (!price || !r.changed.length || example) return null;
    const b = el('button', { type: 'button', class: 'btn', title: `One payment of ${price}, on the Stripe payment page. No renewal.`, 'aria-label': `Get the whole fix for ${price}: opens the Stripe payment page` }, `Get the whole fix, ${price}`);
    const msg = el('p', { role: 'status' });
    b.addEventListener('click', async () => {
      b.disabled = true;
      track('fix_checkout', { way });
      const a = await callApi(window, 'POST', `${S.path}/api/checkout`, { way, target: repo ? projectTarget(repo) : '' });
      if (a.ok && a.data.url) { window.location.href = a.data.url; return; }
      b.disabled = false;
      msg.textContent = a.error || 'The payment page could not be opened. Try again in a minute.';
    });
    const files = new Set(r.places.map((p) => p.path)).size;
    return el('div', { class: 'buy' }, el('h3', {}, 'The whole job in one go'),
      el('p', {}, `One payment, no renewal. ${files > 1 ? `All ${files} files` : 'Every file'} of the repository, also a private one from your own computer:`),
      el('ul', {}, el('li', {}, 'every place, and one patch file for all of them'), el('li', {}, 'a list of what to test'), el('li', {}, 'a note for your customer or your boss'), el('li', {}, 'a year of Pro: we watch everything else you use and write before it ends')),
      r.unsure ? el('p', {}, S.unsureOffer) : '',   // row 7309: not everyone needs the change
      b, msg, el('p', { class: 'muted small' }, `Lines marked "Needs you" are listed with the reason, but their change is yours to write.${r.draftDiff ? S.draftWarning || ' Go and C# changes are not compiled by us.' : ''} No refunds.`));
  }

  function draw(files, repo) {
    let way = S.start((w) => patchOf(S, files, w));
    const first = patchOf(S, files, way);
    const alone = !first.places.length && S.alone && S.alone(files);   // row 7308: a list of links without code
    if (alone) { show(...alone); return 1; }
    if (!first.places.length) {
      show(el('h2', {}, `No call to ${S.what} here`), el('p', {}, repo
        ? `We read ${repo.code.length} code files of ${repoLabel(repo)}${repo.skipped && repo.skipped.over ? ` and left out ${repo.skipped.over} more` : ''}. None of them calls it.`
        : S.nothing),
      el('p', {}, el('a', { href: repo ? `/scan/?repo=${encodeURIComponent(projectTarget(repo))}` : '/scan/', title: 'Check for everything else that is ending' }, 'Check for everything else that is ending')));
      return 0;
    }
    const head = el('h2', { id: 'found', tabindex: '-1' });
    const list = el('div', {});
    const change = el('div', {});
    const pay = el('div', {});
    // What can be changed can depend on the way out, so every choice draws the list again.
    const fill = () => {
      const special = S.special(way, files);
      const r = special ? first : patchOf(S, files, way);
      const others = r.changed.length - 1;
      head.textContent = (special && special.head) || summary(S, r);
      list.replaceChildren(...(special && special.head ? [] : [placeList(r.places, repo)]));   // row 7309: a choice that says nothing has to change
      if (special) change.replaceChildren(special);
      else if (others > 0) change.replaceChildren(el('p', {}, `Here is the finished change for ${r.changed[0].path}. The other ${others === 1 ? 'file works' : `${others} files work`} the same way.`), changeView(S, patchOf(S, files, way, r.changed[0].path), way));
      else if (!others) change.replaceChildren(changeView(S, r, way));
      else change.replaceChildren(el('p', {}, 'No line here can be changed by a patch. The reason stands at each line above.'), changeView(S, r, way));
      const o = special ? null : offer(r, repo, way);
      pay.replaceChildren(...(o ? [o] : []));
    };
    fill();
    show(head, el('p', {}, S.ends(first)), list, wayPicker(S, way, first, (v) => { way = v; track('fix_way', { way: v }); fill(); }), ...(S.extra ? S.extra(files, fill) : []), el('h2', {}, 'The finished change'), change, pay);
    return first.places.length;
  }

  // Row 7308: what a service needs to know before the change is written (S.prepare), such as where its short links lead.
  const look = async (files, repo) => { if (S.prepare) await S.prepare(files, status); return draw(files, repo); };

  async function website(address) {
    const r = await callApi(window, 'POST', '/scan/api/site', { url: address });
    if (!r.ok) throw new Error(r.error);
    const res = r.data.result;
    const calls = (res.calls || []).filter((c) => S.ids.includes(c.id));
    if (!calls.length) {
      show(el('h2', {}, `No call to ${S.what} in the scripts of ${res.domain}`), el('p', {}, 'We read the page and its own scripts. What runs on the server cannot be seen from outside: paste that code or its repository above.'));
      return 0;
    }
    const ul = el('ul', { class: 'places' });
    for (const c of calls) ul.append(el('li', {}, el('span', { class: 'where' }, c.seen), ' Needs you', el('p', { class: 'why' }, S.inPage)));
    show(el('h2', { id: 'found', tabindex: '-1' }, `${res.domain} calls ${S.what}`), el('p', {}, S.ends(null)), ul, ...S.afterSite());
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
      await loadRegistry(S);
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
  // An address of the service itself is something to check, not a website to visit (row 7308).
  const read = (text) => { const r = readInput(text); return r.kind === 'website' && S.asCode && S.asCode(r.value) ? { ...r, kind: 'code' } : r; };
  box.addEventListener('input', () => {
    const r = read(box.value);
    const line = $('read-as');
    line.hidden = r.kind === 'empty';
    line.textContent = { repository: 'Reading this as a public repository.', website: 'Reading this as a website.', code: 'Reading this as code.' }[r.kind] || '';
  });
  const asCode = (text) => run(() => look([{ path: S.nameFor(S.guessLang(text)), text }], null), 'code');
  $('f').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = read(box.value);
    if (r.kind === 'empty') { status('Paste some code, a repository address or a website first.', true); box.focus(); return; }
    if (r.kind === 'code') { asCode(box.value); return; }
    if (r.kind === 'website') { status('Reading the page and its scripts (up to 30 seconds)...'); run(() => website(r.value), 'website'); return; }
    const target = parseRepoUrl(r.value);
    if (!target) { status('That is not a repository address we can read.', true); return; }
    run(async () => { const repo = await readRepo(window, target, status, { more: S.more, first: S.first }); return look([...repo.code, ...repo.manifests], repo); }, 'repository');
  });
  $('try').addEventListener('click', () => { box.value = S.example.text; box.dispatchEvent(new Event('input')); run(() => look([S.example], null), 'example'); });
  $('files').addEventListener('change', async (e) => {
    const list = [...e.target.files].filter((f) => f.size <= 2e6).slice(0, 200);
    $('chosen').textContent = `${list.length} file${list.length === 1 ? '' : 's'} chosen`;
    const files = await Promise.all(list.map(async (f) => ({ path: f.name, text: await f.text() })));
    if (files.length) run(() => look(files, null), 'code');
  });
  callApi(window, 'GET', `${S.path}/api/price`).then((r) => { if (r.ok && r.data && r.data.price) price = r.data.price; });
  // A link can bring the address along: ?repo=owner/name
  const given = new URLSearchParams(window.location.search).get('repo');
  if (given && parseRepoUrl(given)) { box.value = given; box.dispatchEvent(new Event('input')); $('f').requestSubmit(); }
}
