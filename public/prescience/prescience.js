// Row 6067: the /prescience page. A repository address, a dependency file or an SBOM in; the futures out (Dies for sure /
// Likely / Safe for now, with the chance for 6, 12 and 24 months), a share link and card, and the way to keep watching.
// The repository is read from this page (repo.js); only package names and versions go to /scan/api/check.
import { callApi, loadJson, boot } from '/scan/lib/api.js';
import { forecastFiles, headline, firstToBreak } from '/scan/forecast-run.js';
import { renderFutures, lanesOf } from '/scan/futures-ui.js';
import { parseRepoUrl, readRepo, projectTarget, repoLabel, treeUrl } from '/scan/repo.js';

// A file anyone could have. Every line of its answer comes from the live check when it runs.
export const SAMPLE = JSON.stringify({
  name: 'sample-app',
  engines: { node: '>=22' },
  dependencies: { '@react-native-firebase/dynamic-links': '^18.0.0', request: '^2.88.2', 'node-sass': '^7.0.0', express: '^4.18.2', uuid: '^8.3.2' },
}, null, 2);

const todayIso = () => new Date().toISOString().slice(0, 10);
const cardOf = (sure) => `/prescience/og/sure-${Math.min(5, sure)}.png`;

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
  let shareLink = '';

  function show(f, { target = null } = {}) {
    const sure = f.lanes.sure.length;
    const likely = f.lanes.likely.length;
    try { window.scriptsoldTrack && window.scriptsoldTrack('try_box_result', { outcome: sure ? 'dies' : likely ? 'likely' : 'safe', sure, likely }); } catch {}
    const big = $('big');
    big.replaceChildren();
    const first = firstToBreak(f);
    big.append(el(doc, 'p', { class: `big-n ${sure ? 'bad' : 'good'}`, title: 'Things with a published end date inside 24 months, or already ended' }, sure ? `${sure} ${sure === 1 ? 'thing dies' : 'things die'} for sure` : 'Nothing dies for sure'));
    big.append(el(doc, 'p', { class: 'big-sub' }, `${likely} likely, ${f.lanes.safe.length} safe for now${f.quiet ? `, ${f.quiet} with no sign` : ''}.${first ? ` ${first[0].toUpperCase()}${first.slice(1)}.` : ''}`));
    $('lanes').replaceChildren(renderFutures(lanesOf(f), { heading: 'What dies first, and when', level: 'h2', moreHref: '#method' }));
    const q = new URLSearchParams();
    if (target) q.set('repo', target);
    q.set('s', String(sure));
    q.set('l', String(likely));
    const link = `${win.location.origin}/prescience?${q}`;
    $('share-line').textContent = headline(f);
    $('card').setAttribute('href', cardOf(sure));
    // Row 6119: "Watch it every week" keeps the repository through sign-up (the projects page offers to save it).
    const go = $('share').querySelector('a.go');
    if (go) go.setAttribute('href', target ? `/projects/?watch_repo=${encodeURIComponent(target)}` : '/projects/');
    shareLink = link;
    $('copy').textContent = 'Copy the link';
    $('share').hidden = false;
    win.history.replaceState(null, '', `/prescience?${q}`);
  }

  async function run(ev) {
    if (ev) ev.preventDefault();
    $('out').hidden = false;
    $('share').hidden = true;
    $('big').replaceChildren();
    $('lanes').replaceChildren();
    callApi(win, 'POST', '/scan/api/start', { from: '/prescience/' }).catch(() => {});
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
    else { status('Paste a dependency file or an SBOM, enter a repository address, or try the sample.'); return; }
    status('Checking...');
    const f = await forecastFiles(files, { registry, check, today: todayIso(), archived, onProgress: (n, of) => status(`Checking... ${n} of ${of}`) });
    const r = f.read;
    if (!r.files && !r.apis) { status('No dependency file or listed API was found. Paste a package.json, requirements.txt, go.mod or another dependency file, or an SBOM.'); return; }
    status(`${r.packages} packages, ${r.runtimes} runtimes and ${r.apis} listed API${r.apis === 1 ? '' : 's'} read on ${f.today}.${r.not_checked ? ` ${r.not_checked} more packages were not looked up.` : ''}${r.failed ? ` ${r.failed} could not be checked just now.` : ''}`);
    show(f, { target });
  }

  $('pf').addEventListener('submit', run);
  // Row 6138: the method sits folded until someone asks for it ("How it works" under a result opens it).
  const openMethod = () => { const d = $('method-d'); if (d) d.open = true; };
  doc.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href="#method"]'); if (a) openMethod(); });
  if (win.location.hash === '#method') openMethod();
  $('copy').addEventListener('click', async () => { try { await win.navigator.clipboard.writeText(shareLink); $('copy').textContent = 'Link copied'; } catch { $('copy').textContent = shareLink; } });
  $('sample').addEventListener('click', () => { $('repo').value = ''; $('deps').value = SAMPLE; run(); });
  const q = new URLSearchParams(win.location.search);
  const repo = q.get('repo');
  if (repo) { $('repo').value = repo; run(); }   // owner/name, gitlab.com/..., bitbucket.org/..., dev.azure.com/... (parseRepoUrl reads each)
  else if (q.has('s')) {
    const s = Number(q.get('s')) || 0;
    const l = Number(q.get('l')) || 0;
    $('shared').textContent = `A shared forecast: ${s} ${s === 1 ? 'thing dies' : 'things die'} for sure, ${l} likely. Paste yours below to see your own.`;
    $('shared').hidden = false;
  }
}

boot(init);
