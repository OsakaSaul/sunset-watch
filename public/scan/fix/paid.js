// Rows 7292 and 7306: the paid page of a service that ends. The token in the address says what was bought (src/api/whole-fix.js); the project is read here,
// from a folder of this computer or from its public host, and never sent.
import { callApi } from '/scan/lib/api.js';
import { keepWatch } from '/scan/lib/kept-watch.js';
import { parseRepoUrl, pickFiles, projectTarget, readRepo, repoLabel } from '/scan/repo.js';
import { changeView, copyButton, el, loadRegistry, patchOf, placeList, save, summary, wayPicker } from '/scan/fix/view.js';

/** S: what the page of one service says and does (its view.js). */
export function startPaid(S) {
  const $ = (id) => document.getElementById(id);
  const token = window.location.pathname.split('/').filter(Boolean).pop();
  let way = '';
  let target = '';

  function status(text, bad = false) { const s = $('status'); s.hidden = !text; s.textContent = text; s.className = bad ? 'err' : 'muted'; }

  function testList(r) {
    const ol = el('ol', { class: 'tests' });
    for (const [what, how] of S.tests(r, way)) ol.append(el('li', {}, el('label', {}, el('input', { type: 'checkbox', title: `Done: ${what}` }), el('strong', {}, ` ${what}: `), how)));
    return ol;
  }

  async function draw(files, repo, left) {
    const out = $('out');
    if (S.prepare) await S.prepare(files, status);   // row 7308
    let extra = null;
    const fill = () => {
      const r = patchOf(S, files, way);
      if (!r.places.length) {
        out.replaceChildren(el('h2', {}, `No call to ${S.what} here`), el('p', {}, `${files.length} files were read and none of them calls it. Is it another folder or repository? This page works for the right one too.`),
          r.unsure ? wayPicker(S, way, r, (v) => { way = v; fill(); }, { paid: true }) : '');   // row 7309: lines the person called unaffected
        out.hidden = false;
        return;
      }
      const letter = S.note(r, way, { what: repo ? repoLabel(repo) : '' });
      const list = S.tests(r, way).map(([a, b], i) => `${i + 1}. ${a}: ${b}`).join('\n');
      const dl = (name, text, words, tip) => { const b = el('button', { type: 'button', class: 'btn-quiet', title: tip, 'aria-label': `${words}: ${tip}` }, words); b.addEventListener('click', () => save(name, text)); return b; };
      out.replaceChildren(el('h2', { id: 'found', tabindex: '-1' }, `2. ${summary(S, r)}`),
        left ? el('p', { class: 'err' }, left) : '',
        wayPicker(S, way, r, (v, name) => { way = v; fill(); $('out').querySelector(`input[name=${name}]:checked`).focus(); }, { paid: true }),
        el('details', { open: r.places.length <= 12 }, el('summary', { title: 'Every line that uses the ended service' }, `Every place (${r.places.length})`), placeList(r.places, repo)), ...(extra ||= S.extra ? S.extra(files, fill) : []),
        el('h2', {}, '3. The whole change'), r.changed.length ? '' : el('p', {}, 'No line here can be changed by a patch. The reason stands at each line above.'), changeView(S, r, way),
        el('h2', {}, '4. Test it'), testList(r), el('div', { class: 'acts' }, dl('tests.txt', list, 'Download the test list', 'the list as a text file')),
        el('h2', {}, '5. The note for your customer or boss'), el('div', { class: 'acts' }, copyButton(() => letter, 'Copy the note', 'the whole text, ready to send'), dl('note.txt', letter, 'Download the note', 'the note as a text file')), el('pre', { class: 'patch letter' }, letter));
      out.hidden = false;
    };
    fill();
    const h = $('found');
    if (h) { h.focus({ preventScroll: true }); h.scrollIntoView({ block: 'start' }); }
  }

  let running = false;
  let next = null;   // row 7307: a folder chosen while the bought repository is still being read was ignored without a word
  async function run(job) {
    if (running) { next = job; return; }
    running = true;
    $('out').hidden = true;
    try { await loadRegistry(S); await job(); status(''); } catch (e) { status(e.message || 'That did not work. Try again in a minute.', true); } finally { running = false; }
    if (next) { const later = next; next = null; await run(later); }
  }

  const readRepository = (address) => run(async () => {
    const t = parseRepoUrl(address);
    if (!t) throw new Error('That is not a repository address we can read. A private one: choose its folder on your computer.');
    const repo = await readRepo(window, t, status, { more: S.more, first: S.first });
    target = projectTarget(repo);
    const missed = (repo.skipped?.over || 0) + (repo.failed || 0);
    await draw([...repo.code, ...repo.manifests], repo, missed || repo.truncated ? `${missed ? `${missed} files` : 'Some files'} of this repository were not read: it is too large to read from its host in one go. Choose its folder on your computer to have all of them read.` : '');
  });

  $('repo-form').addEventListener('submit', (e) => { e.preventDefault(); readRepository($('repo').value); });
  $('folder').addEventListener('change', (e) => {
    const list = [...e.target.files].map((f) => ({ f, type: 'blob', path: (f.webkitRelativePath || f.name).split('/').slice(f.webkitRelativePath ? 1 : 0).join('/'), size: f.size }));
    if (!list.length) return;
    run(async () => {
      const parts = [];
      // pickFiles looks at 20,000 entries at a time; folders that are never read (node_modules and the like) go first.
      const kept = list.filter((x) => !/(^|\/)(node_modules|\.git|vendor|__pycache__|site-packages|dist|build|target|bin|obj)\//.test(x.path));
      for (let i = 0; i < kept.length; i += 20000) parts.push(pickFiles(kept.slice(i, i + 20000), { codeFiles: 20000, totalBytes: 1e9, more: S.more }));
      const picked = parts.flatMap((p) => [...p.code, ...p.manifests]);
      const big = parts.reduce((n, p) => n + p.skipped.big + p.skipped.over, 0);
      const files = [];
      for (let i = 0; i < picked.length; i += 50) {
        status(`Reading ${Math.min(i + 50, picked.length)} of ${picked.length} files...`);
        files.push(...await Promise.all(picked.slice(i, i + 50).map(async (x) => ({ path: x.path, text: await x.f.text() }))));
      }
      await draw(files, null, big ? `${big} very large ${big === 1 ? 'file was' : 'files were'} not read. If one of them calls ${S.what}, choose it on the free page.` : '');
    });
  });
  $('watch').addEventListener('click', () => { if (target) keepWatch(window, { kind: 'repo', target }, `${S.path}/`); window.location.href = '/projects/'; });

  async function open(tries = 0) {
    const r = await callApi(window, 'POST', `${S.path}/api/purchase`, { token });
    if (!r.ok) {
      if (r.status === 402 && tries < 5) { $('lede').textContent = 'The payment is not confirmed yet. Looking again...'; setTimeout(() => open(tries + 1), 4000); return; }
      $('lede').textContent = r.status === 402 ? 'This payment is not finished. If you have just paid, reload this page in a minute.' : r.error || 'This page could not be opened. Try again in a minute.';
      return;
    }
    const d = r.data;
    way = S.wayOk(d.way);
    target = d.target || '';
    $('lede').textContent = 'Thank you. The payment has arrived. Everything you bought is on this page.';
    $('year').textContent = `Until ${d.until.slice(0, 10)} we look at everything else this project uses and write to you before it ends. Sign in on the Projects page with the address you paid with${d.email ? ` (${d.email})` : ''}: you get a link by email, no password. The year ends by itself.`;
    $('paid').hidden = false;
    if (target) { $('repo').value = target; readRepository(target); }
  }
  open();
}
