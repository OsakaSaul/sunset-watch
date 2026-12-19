// Row 5929 (2026-12-19): the "is <package> deprecated?" pilot, 20 pages at scriptsold.com/package/<ecosystem>/<name>/.
// Facts come from data/package-facts.json (scripts/package-facts.mjs, run by hand: registry notice, dates, downloads, OSV);
// the replacements, the migration snippet and the "why is it still installed" line come from data/package-pages.json.
// The build never fetches anything. A page is written only when its facts are complete (a notice in the package's own
// words, a last release date, a download count); a page that would be padding is refused, and the build says which.
// The scan box is the Scan page's own form (scanBlock, as on the suite home), prefilled with a manifest naming the package;
// /scan/scan.js runs it in this page and counts the start (no content sent; see /scan/api/start).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanBlock } from './home-page.mjs';
import { INDEXNOW_KEY } from './site-pages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const PACKAGE_ORIGIN = 'https://scriptsold.com';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDate = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const ECO = { npm: 'npm', pypi: 'PyPI' };
const num = (n) => Number(n).toLocaleString('en-US');

// A scoped npm name is written with %40: the asset server answers /@scope/ with a redirect to /%40scope/.
export const packagePath = (eco, name) => `/package/${eco}/${name.replace(/^@/, '%40')}/`;
export const packageUrl = (eco, name) => `${PACKAGE_ORIGIN}${packagePath(eco, name)}`;

// The notice, shortened to whole sentences (at most about 240 characters), never cut mid-word.
export function shortNotice(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= 240) return t;
  const parts = t.match(/[^.!?]+[.!?]+(\s|$)/g) || [t];
  let out = '';
  for (const p of parts) { if ((out + p).length > 240) break; out += p; }
  return (out || t.slice(0, t.lastIndexOf(' ', 237)) + '…').trim();
}

// Downloads now against the same week a year earlier, in words.
export function trend(d) {
  if (d.count == null) return null;
  if (d.year_ago == null || !d.year_ago) return { now: d.count, line: `${num(d.count)} downloads last week.` };
  const pct = Math.round(((d.count - d.year_ago) / d.year_ago) * 100);
  const dir = pct > 0 ? `up ${pct}%` : pct < 0 ? `down ${Math.abs(pct)}%` : 'unchanged';
  return { now: d.count, pct, line: `${num(d.count)} downloads in the week ${d.window.replace(':', ' to ')}, ${dir} on the same week a year earlier (${num(d.year_ago)}).` };
}

// The facts a page needs. Returns the list of what is missing (empty when the page may be published).
export function missingFacts(f, e) {
  const miss = [];
  if (!f || f.error) return [`facts: ${f?.error || 'none fetched'}`];
  const notice = e.notice || f.deprecated;
  if (!notice) miss.push('notice');
  if (!f.last_publish) miss.push('last release date');
  if (f.downloads?.count == null) miss.push('downloads');
  if (!e.replacements?.length) miss.push('replacements');
  if (!e.before || !e.after) miss.push('migration snippet');
  if (!f.osv?.checked) miss.push('vulnerability check');
  return miss;
}

const manifestFor = (eco, name, version) => (eco === 'pypi'
  ? `# requirements.txt\n${name}==${version}\n`
  : `{\n  "name": "my-app",\n  "dependencies": {\n    "${name}": "^${version}"\n  }\n}\n`);

// The scan form from the Scan page, with the box prefilled and its label and note fitted to this page.
export function packageScanBlock(scanHtml, eco, name, version) {
  let block = scanBlock(scanHtml);
  block = block.replace(/(<textarea id="code"[^>]*>)<\/textarea>/, (_, open) => `${open}${esc(manifestFor(eco, name, version))}</textarea>`);
  if (!block.includes(esc(`"${name}"`)) && !block.includes(`${esc(name)}==`)) throw new Error(`package-pages: the scan box was not prefilled for ${name}`);
  return block;
}

function vulnBlock(f) {
  const v = f.osv.vulns || [];
  if (!v.length) return `<p>No known vulnerability is recorded for version ${esc(f.latest)} in <a href="https://osv.dev/list?ecosystem=${encodeURIComponent(f.ecosystem === 'pypi' ? 'PyPI' : 'npm')}&amp;q=${encodeURIComponent(f.name)}" title="Search OSV, the open vulnerability database, for this package" rel="noopener">OSV</a>. Deprecated means it will not get a fix if one is found.</p>`;
  return `<p>${v.length} known ${v.length === 1 ? 'vulnerability affects' : 'vulnerabilities affect'} version ${esc(f.latest)}, the last release, so there is no fixed version to update to:</p>
<ul class="vulns">${v.map((x) => `<li><a href="https://osv.dev/vulnerability/${encodeURIComponent(x.id)}" title="The OSV record for ${esc(x.id)}" rel="noopener">${esc(x.aliases[0] || x.id)}</a> ${esc(x.summary)}</li>`).join('')}</ul>`;
}

export function packagePage(f, e, scanHtml, all) {
  const eco = ECO[f.ecosystem];
  const notice = shortNotice(e.notice || f.deprecated);
  const noticeWhere = e.notice_where || `the ${f.name} entry on ${eco}`;
  const d = trend(f.downloads);
  const depLine = f.ecosystem === 'npm'
    ? (f.deprecated_versions === f.versions ? `All ${f.versions} published versions carry the deprecation notice.` : `${f.deprecated_versions} of its ${f.versions} published versions carry the deprecation notice, including the latest.`)
    : `It has ${f.versions} releases on PyPI.`;
  const title = `Is ${f.name} deprecated? Yes. What to use instead | Scriptsold`;
  const cut = (t, n) => (t.length <= n ? t : `${t.slice(0, t.lastIndexOf(' ', n))}…`);
  const description = `${f.name} on ${eco} is deprecated: "${cut(notice, 100)}" Last release ${f.latest} on ${longDate(f.last_publish)}. Downloads, known vulnerabilities, replacements and the migration code.`;
  const others = all.filter((o) => !(o.eco === f.ecosystem && o.name === f.name));
  const ld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Scriptsold', item: `${PACKAGE_ORIGIN}/scan/` },
    { '@type': 'ListItem', position: 2, name: 'Deprecated packages', item: `${PACKAGE_ORIGIN}/package/` },
    { '@type': 'ListItem', position: 3, name: f.name, item: packageUrl(f.ecosystem, f.name) },
  ] };
  const ciSnippet = `npx scriptsold scan . --fail-on deprecated`;
  const actionSnippet = `# .github/workflows/scriptsold.yml
name: Dead API and package check
on: [pull_request]
permissions:
  contents: read
  pull-requests: write
  security-events: write
jobs:
  scriptsold:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: OsakaSaul/scriptsold-action@v0.1.2
        with:
          fail-on: deprecated`;
  const snip = (id, label, code, tip) => `<div class="snip"><div class="snip-head"><span>${esc(label)}</span><button type="button" class="copy" data-copy="${id}" title="${esc(tip)}" aria-label="Copy: ${esc(tip)}">Copy</button></div><pre id="${id}"><code>${esc(code)}</code></pre></div>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${packageUrl(f.ecosystem, f.name)}">
<link rel="stylesheet" href="/package/styles.css">
<link rel="stylesheet" href="/package/scan.css">
<link rel="stylesheet" href="/package/package.css">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body class="pkg">
<a class="skip" href="#main-content" title="Skip to the page content" aria-label="Skip to the page content: jump past the menu">Skip to the page content</a>
<header class="bar">
<div class="bar-in">
<p class="brand"><a href="/scan/" title="Scriptsold: scan your code for dead APIs and deprecated packages" aria-label="Scriptsold: scan your code">Scriptsold</a></p>
<nav aria-label="Main"><ul>
<li><a href="/scan/" title="Paste code and find dead or dying APIs and deprecated packages in it" aria-label="Scan: paste code and find dead APIs and deprecated packages">Scan</a></li>
<li><a href="/package/" title="Every deprecated package with a page here" aria-label="Packages: every deprecated package with a page here">Packages</a></li>
<li><a href="https://watch.scriptsold.com/graveyard/" title="Every dead and dying API with a dated notice" aria-label="Graveyard: every dead and dying API with a dated notice">Graveyard</a></li>
</ul></nav>
</div>
</header>
<main id="main-content">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/package/" title="Every deprecated package with a page here">Deprecated packages</a> › ${esc(eco)} › <span>${esc(f.name)}</span></nav>
<h1>Is ${esc(f.name)} deprecated?</h1>
<p class="answer"><strong>Yes.</strong> ${esc(f.name)} on ${esc(eco)} is deprecated. ${esc(depLine)} Its last release was ${esc(f.latest)}, on ${esc(longDate(f.last_publish))}.</p>
<figure class="notice">
<blockquote cite="${esc(e.notice_link || f.registry_url)}"><p>${esc(notice)}</p></blockquote>
<figcaption>The notice, from <a href="${esc(f.registry_url)}" title="The ${esc(f.name)} page on ${esc(eco)}" rel="noopener">${esc(noticeWhere)}</a>${e.notice_link && e.notice_link !== f.registry_url && !e.notice_where ? `, which links <a href="${esc(e.notice_link)}" title="The page the notice links" rel="noopener">the maintainers' explanation</a>` : ''}.</figcaption>
</figure>

<h2>The facts</h2>
<table class="pkg-facts">
<tbody>
<tr><th scope="row">Last release</th><td>${esc(f.latest)}, ${esc(longDate(f.last_publish))}</td></tr>
<tr><th scope="row">First release</th><td>${f.first_publish ? esc(longDate(f.first_publish)) : 'not recorded'}</td></tr>
<tr><th scope="row">Downloads</th><td>${esc(d.line)}${f.ecosystem === 'pypi' ? ' A year-ago figure is not published for PyPI packages.' : ''}</td></tr>
<tr><th scope="row">Why it is still installed</th><td>${esc(e.why)}</td></tr>
<tr><th scope="row">Checked</th><td>${esc(longDate(f.fetched_at))}, from the ${esc(eco)} registry, ${f.ecosystem === 'pypi' ? 'pypistats' : 'the npm downloads API'} and OSV</td></tr>
</tbody>
</table>

<h2>Known vulnerabilities</h2>
${vulnBlock(f)}

<h2>What to use instead</h2>
<ul class="repl">
${e.replacements.map((r) => `<li><a href="${esc(r.href)}" title="${esc(r.line)}" rel="noopener"><strong>${esc(r.name)}</strong></a> ${esc(r.line)}</li>`).join('\n')}
</ul>

<h2>Migrate</h2>
<div class="migrate">
${snip('snip-before', 'Before', e.before, `Copy the code that uses ${f.name}`)}
${snip('snip-after', 'After', e.after, 'Copy the replacement code')}
</div>

<section class="scanbox" aria-labelledby="scan-h">
<h2 id="scan-h">Is it in your project?</h2>
<p class="sub">Paste your ${f.ecosystem === 'pypi' ? 'requirements.txt or pyproject.toml' : 'package.json or lock file'} (the box holds an example naming ${esc(f.name)}) and press Scan. It also finds dead APIs, end-of-life runtimes and other deprecated packages.</p>
${packageScanBlock(scanHtml, f.ecosystem, f.name, f.latest)}
</section>

<section aria-labelledby="watch-h">
<h2 id="watch-h">Watch for it in every pull request</h2>
<p>The Scriptsold GitHub Action and command line fail a build that still depends on a deprecated package, so ${esc(f.name)} cannot come back unnoticed.</p>
<p><a class="cta" href="https://github.com/OsakaSaul/scriptsold-action" title="The Scriptsold GitHub Action: fail a pull request that adds a dead API or deprecated package" rel="noopener">Watch it in CI</a></p>
<div class="snips">
${snip('snip-action', '.github/workflows/scriptsold.yml', actionSnippet, 'Copy the GitHub Action workflow')}
${snip('snip-cli', 'Terminal', ciSnippet, 'Copy the command')}
</div>
</section>

<section aria-labelledby="more-h">
<h2 id="more-h">Other deprecated packages</h2>
<ul class="others">${others.map((o) => `<li><a href="${packagePath(o.eco, o.name)}" title="Is ${esc(o.name)} deprecated? The notice, dates and replacements">${esc(o.name)}</a> <span class="muted">${esc(ECO[o.eco])}</span></li>`).join('')}</ul>
</section>
<p class="disclaimer">Not affiliated with, endorsed by or sponsored by the maintainers or services named here. Facts are read from public registries on the date shown.</p>
</main>
<script type="module" src="/scan/scan.js"></script>
<script type="module" src="/home/home.js"></script>
</body>
</html>
`;
}

export function packageIndex(list) {
  const rows = list.map(({ f }) => `<li><a href="${packagePath(f.ecosystem, f.name)}" title="Is ${esc(f.name)} deprecated? The notice, dates and replacements"><strong>${esc(f.name)}</strong></a> <span class="muted">${esc(ECO[f.ecosystem])}, last release ${esc(longDate(f.last_publish))}</span></li>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Deprecated npm and PyPI packages still in wide use | Scriptsold</title>
<meta name="description" content="${list.length} widely used npm and PyPI packages that their maintainers deprecated, each with the notice, the last release, downloads, known vulnerabilities and what to use instead.">
<link rel="canonical" href="${PACKAGE_ORIGIN}/package/">
<link rel="stylesheet" href="/package/styles.css">
<link rel="stylesheet" href="/package/package.css">
</head>
<body class="pkg">
<a class="skip" href="#main-content" title="Skip to the page content" aria-label="Skip to the page content: jump past the menu">Skip to the page content</a>
<header class="bar">
<div class="bar-in">
<p class="brand"><a href="/scan/" title="Scriptsold: scan your code for dead APIs and deprecated packages" aria-label="Scriptsold: scan your code">Scriptsold</a></p>
<nav aria-label="Main"><ul>
<li><a href="/scan/" title="Paste code and find dead or dying APIs and deprecated packages in it" aria-label="Scan: paste code and find dead APIs and deprecated packages">Scan</a></li>
<li><a href="/package/" aria-current="page" title="Every deprecated package with a page here" aria-label="Packages: every deprecated package with a page here">Packages</a></li>
<li><a href="https://watch.scriptsold.com/graveyard/" title="Every dead and dying API with a dated notice" aria-label="Graveyard: every dead and dying API with a dated notice">Graveyard</a></li>
</ul></nav>
</div>
</header>
<main id="main-content">
<h1>Deprecated packages still in wide use</h1>
<p class="sub">Each of these is deprecated by its own maintainers and still downloaded every week. Each page quotes the notice and gives the replacement and the code to switch.</p>
<ul class="pkglist">
${rows}
</ul>
<p><a class="cta" href="/scan/" title="Paste a package.json or requirements.txt and find every deprecated package in it">Scan your project</a></p>
</main>
</body>
</html>
`;
}

export const packageSitemap = (paths) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((p) => `<url><loc>${PACKAGE_ORIGIN}${p}</loc></url>`).join('\n')}
</urlset>
`;

// Every file of the pilot, keyed by its path under public/. Throws when a page lacks facts (no padding is published).
export function packageAssets() {
  const facts = JSON.parse(read('data', 'package-facts.json'));
  const { pages } = JSON.parse(read('data', 'package-pages.json'));
  const scanHtml = read('public', 'scan', 'index.html');
  const list = pages.map((e) => ({ e, f: facts.find((x) => x.ecosystem === e.eco && x.name.toLowerCase() === e.name.toLowerCase()) }));
  const refused = list.map(({ e, f }) => ({ name: e.name, miss: missingFacts(f, e) })).filter((r) => r.miss.length);
  if (refused.length) throw new Error(`package-pages: not published, facts missing: ${refused.map((r) => `${r.name} (${r.miss.join(', ')})`).join('; ')}`);
  const all = list.map(({ f }) => ({ eco: f.ecosystem, name: f.name }));
  const files = {};
  for (const { e, f } of list) files[`package/${f.ecosystem}/${f.name}/index.html`] = packagePage(f, e, scanHtml, all);
  files['package/index.html'] = packageIndex(list);
  const paths = ['/package/', ...list.map(({ f }) => packagePath(f.ecosystem, f.name))];
  files['package/sitemap.xml'] = packageSitemap(paths);
  // IndexNow for scriptsold.com: the key file under /package/ (the host's root belongs to the frozen Kiroween site),
  // which authorises URLs under /package/ only.
  files[`package/${INDEXNOW_KEY}.txt`] = INDEXNOW_KEY;
  return files;
}
