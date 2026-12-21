// Row 6103: the try box on /how-to-escape-a-dead-api. The same free check as /prescience: the repository is read from
// this page (repo.js); only package names and versions go to /scan/api/check. Then: who is locked in (dies for sure),
// the getaway cars (where to move, when the owner names a successor) and the full futures.
import { callApi, loadJson, boot } from '/scan/lib/api.js';
import { forecastFiles, firstToBreak } from '/scan/forecast-run.js';
import { renderFutures, lanesOf } from '/scan/futures-ui.js';
import { parseRepoUrl, readRepo, projectTarget, repoLabel, treeUrl } from '/scan/repo.js';
import { getawayCars } from '/how-to-escape-a-dead-api/cars.js';

export const SAMPLE = JSON.stringify({
  name: 'sample-app',
  engines: { node: '>=22' },
  dependencies: { '@react-native-firebase/dynamic-links': '^18.0.0', request: '^2.88.2', 'node-sass': '^7.0.0', express: '^4.18.2', uuid: '^8.3.2' },
}, null, 2);

const todayIso = () => new Date().toISOString().slice(0, 10);

function el(doc, tag, attrs = {}, text) {
  const n = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

export function init(doc, win) {
  const $ = (id) => doc.getElementById(id);
  let registry = null;
  const load = async () => { if (!registry) registry = await loadJson(win, '/scan/registry.json'); return registry; };
  const check = async (job) => { const r = await callApi(win, 'POST', '/scan/api/check', job); return r.ok ? r.data : null; };
  const status = (t) => { $('status').textContent = t; };

  function show(f, target) {
    const sure = f.lanes.sure.length;
    const likely = f.lanes.likely.length;
    try { window.scriptsoldTrack && window.scriptsoldTrack('try_box_result', { outcome: sure ? 'dies' : likely ? 'likely' : 'safe', sure, likely }); } catch {}
    const big = $('big');
    big.replaceChildren();
    big.append(el(doc, 'p', { class: `big-n ${sure ? 'bad' : 'good'}`, title: 'Things with a published end date inside 24 months, or already ended' },
      sure ? `${sure} ${sure === 1 ? 'thing is' : 'things are'} locked in a dying API` : 'Nothing is locked in a dying API'));
    const first = firstToBreak(f);
    big.append(el(doc, 'p', { class: 'big-sub' }, `${likely} likely to follow, ${f.lanes.safe.length} safe for now.${first ? ` ${first[0].toUpperCase()}${first.slice(1)}.` : ''}`));
    const cars = getawayCars(f);
    const box = $('cars');
    box.replaceChildren();
    if (cars.length) {
      box.append(el(doc, 'h3', { title: 'Where to move, as the owner of each one names it' }, 'Your getaway cars'));
      const ul = el(doc, 'ul', { class: 'cars' });
      for (const c of cars) {
        const li = el(doc, 'li');
        li.append(el(doc, 'strong', {}, c.name), doc.createTextNode(`: ${c.fix}`));
        ul.append(li);
      }
      box.append(ul);
    } else if (sure || likely) box.append(el(doc, 'p', { class: 'muted' }, 'No successor is named yet for these. The futures below link each one to its source.'));
    $('lanes').replaceChildren(renderFutures(lanesOf(f), { heading: 'Everything we found', level: 'h3', moreHref: '/prescience#method' }));
    const next = $('next');
    next.replaceChildren(
      el(doc, 'a', { class: 'go', href: '/projects/', title: 'Save it as a project: checked every week, one email when something changes' }, 'Watch it every week'),
      doc.createTextNode(' '),
      el(doc, 'a', { class: 'ghost', href: target ? `/prescience?repo=${encodeURIComponent(target)}` : '/prescience', title: 'The same forecast on Prescience, with a share link and card' }, 'Open in Prescience'),
      doc.createTextNode(' '),
      el(doc, 'a', { class: 'ghost', href: '/github', title: 'Fix-it: a reviewed pull request that moves you off a dead API' }, 'Dig the tunnel with Fix-it'),
    );
    next.hidden = false;
  }

  async function run(ev) {
    if (ev) ev.preventDefault();
    $('out').hidden = false;
    $('next').hidden = true;
    $('big').replaceChildren();
    $('cars').replaceChildren();
    $('lanes').replaceChildren();
    callApi(win, 'POST', '/scan/api/start', { from: '/how-to-escape-a-dead-api/' }).catch(() => {});
    try { await load(); } catch { status('The list of APIs did not load. Reload the page and try again.'); return; }
    const addr = $('repo').value.trim();
    let files = [];
    let target = null;
    let archived = null;
    if (addr) {
      const t = parseRepoUrl(addr);
      if (!t) { status('That is not a public GitHub, GitLab, Bitbucket or Azure DevOps repository address.'); return; }
      let r;
      try { r = await readRepo(win, t, status); } catch (e) { status(e.message || 'The repository could not be read. Try again in a minute.'); return; }
      files = [...r.manifests, ...r.code];
      target = projectTarget({ ...t, ...r, host: t.host || r.host });
      if (r.archived) archived = { path: repoLabel(r), url: treeUrl(r) };
    } else if ($('deps').value.trim()) files = [{ path: '', text: $('deps').value }];
    else { status('Paste a dependency file, enter a repository address, or try the sample.'); return; }
    status('Checking...');
    const f = await forecastFiles(files, { registry, check, today: todayIso(), archived, onProgress: (n, of) => status(`Checking... ${n} of ${of}`) });
    const r = f.read;
    if (!r.files && !r.apis) { status('No dependency file or listed API was found. Paste a package.json, requirements.txt, go.mod or another dependency file.'); return; }
    status(`${r.packages} packages, ${r.runtimes} runtimes and ${r.apis} listed API${r.apis === 1 ? '' : 's'} read on ${f.today}.${r.failed ? ` ${r.failed} could not be checked just now.` : ''}`);
    show(f, target);
  }

  $('ef').addEventListener('submit', run);
  $('sample').addEventListener('click', () => { $('repo').value = ''; $('deps').value = SAMPLE; run(); });
  const repo = new URLSearchParams(win.location.search).get('repo');
  if (repo) { $('repo').value = repo; run(); }
}

boot(init);
