// Row 6137: scriptsold.com/exit-plan. The exit-plan evidence pack for teams that must keep a register of their third-party
// technology providers and an exit plan for the critical ones: what is in the pack, how the hashes make it
// tamper-evident, and a free sample pack built from a public repository (data/exit-plan-sample.json, made by
// scripts/exit-plan-sample.mjs). Wording: "evidence to support", never "compliant".
// exitPlanHtml() is sync (build-site writes it with the other pages); exitPlanSample() is async (SHA-256 through
// WebCrypto) and runs at the end of the build. The sample is stamped with the sample check's own time, so a rebuild
// writes the same bytes.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExitPack, registerRows, exitPlans, PACK_SCHEMA } from '../src/lib/exit-pack.js';
import { companyReport, reportHtml, REPORT_CSS } from '../src/lib/company-report.js';
import { PACKAGE_REPLACEMENTS } from '../src/generated/package-replacements.js';
import { RECIPES, RECIPE_RESULTS } from '../src/lib/fix-recipes.js';
import { mainNav } from '../src/lib/main-nav.js';   // release 12-23: one menu

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PATH = '/exit-plan';
export const DIR = 'exit-plan';
const URL_ = `https://scriptsold.com${PATH}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function sampleInput() {
  return JSON.parse(readFileSync(join(root, 'data', 'exit-plan-sample.json'), 'utf8'));
}
export function apiOptions() {
  const t = JSON.parse(readFileSync(join(root, 'public', 'scan', 'replacements.json'), 'utf8'));
  return Object.fromEntries(Object.entries(t.apis || {}).map(([id, opts]) => [id, opts.map((o) => ({ name: o.name, url: o.url || '' }))]));
}
// Row 6194: the company sample (ritekit.com, Saul OK'd): data/exit-plan-company-sample.json, made by scripts/company-sample.mjs.
export function companySampleInput() {
  const c = JSON.parse(readFileSync(join(root, 'data', 'exit-plan-company-sample.json'), 'utf8'));
  // Row 6460: the AI-search readiness check of ritekit.com (src/lib/geo-check.js), saved so a rebuild writes the same bytes.
  c.geo = JSON.parse(readFileSync(join(root, 'data', 'exit-plan-company-geo.json'), 'utf8'));
  // Row 6231: display_names gives a name in full where the store cut it (Google Play keeps 30 characters); only the
  // name changes, every finding, date and score stays as saved.
  const names = Object.entries(c.display_names || {});
  if (!names.length) return c;
  const fix = (v) => (typeof v === 'string' ? names.reduce((s, [a, b]) => s.split(a).join(b), v) : Array.isArray(v) ? v.map(fix) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'url' ? x : fix(x)])) : v);
  return { ...fix(c), display_names: c.display_names };
}
// Row 6226: six invented example companies (data/exit-plan-examples/). The company-level checks (layoffs, status page,
// its own pages) do not apply to an invented company, and the report says so instead of "not checked yet".
export function exampleInputs() {
  const meta = JSON.parse(readFileSync(join(root, 'data', 'exit-plan-examples', 'examples.json'), 'utf8'));
  return meta.order.map((slug) => {
    const c = JSON.parse(readFileSync(join(root, 'data', 'exit-plan-examples', `${slug}.json`), 'utf8'));
    const m = meta.examples[slug];
    const na = 'does not apply: an invented example company';
    const doom = { ...c.doom, label: 'Example company', checked: (c.doom.checked || []).map((x) => (x.read ? x : { ...x, result: na })) };
    const items = (c.items || []).map((i) => (i.kind === 'vendor' ? { ...i, name: `${m.name} (invented example)`, status: 'example', note: 'Invented example company' } : i));
    return { ...c, items, slug, name: `${m.name} (invented example)`, type: m.type, fixed_first: m.fixed_first, doom, heading: `Example: ${m.type.toLowerCase()}, ${m.name} (an invented company)` };
  });
}
export const exampleZip = (c) => `${DIR}/example-${c.slug}.zip`;
export const exampleDir = (c) => `${DIR}/examples/${c.slug}`;
export const companyZip = (c) => `${DIR}/sample-${c.domain.replace(/[^a-z0-9.-]/g, '-')}.zip`;
export const companyDir = (c) => `${DIR}/${c.domain.replace(/[^a-z0-9.-]/g, '-')}`;
// Row 6197: the sample is the same report a buyer gets, headed "The company sample: <domain>".
export const companyHeading = (c) => `The company sample: ${c.domain}`;
const companyOpts = (c) => ({ generatedAt: c.checked_at, apiOptions: c.api_options || {}, audit: c.audit, risks: c.risks, doom: c.doom, graveyard: c.graveyard || [], domain: c.domain, companyName: c.name || c.domain, heading: c.heading || companyHeading(c), geo: c.geo || null });
export async function companyPack(c) {
  return buildExitPack({ kind: 'vendor', name: `${c.domain} (sample)`, target: c.domain }, { checked_at: c.checked_at, items: c.items }, companyOpts(c));
}
export function companyModel(c) {
  return companyReport({ domain: c.domain, name: c.name || c.domain, heading: c.heading || companyHeading(c), checked_at: c.checked_at, doom: c.doom, graveyard: c.graveyard || [], audit: c.audit });
}
const sampleName = (s) => s.project.target.split('/').pop();
export const sampleZip = (s) => `${DIR}/sample-${sampleName(s)}.zip`;

/** The sample pack's files, written under public/exit-plan/. */
export async function exitPlanSample() {
  const s = sampleInput();
  const pack = await buildExitPack({ ...s.project, name: `${s.project.target} (sample)` }, s.result, { generatedAt: s.result.checked_at, apiOptions: apiOptions(), packageReplacements: PACKAGE_REPLACEMENTS });
  const out = { [sampleZip(s)]: pack.zip };
  for (const f of pack.files) out[`${DIR}/sample/${f.name}`] = f.data;
  const c = companySampleInput();
  const cp = await companyPack(c);
  out[companyZip(c)] = cp.zip;
  for (const f of cp.files) out[`${companyDir(c)}/${f.name}`] = f.data;
  for (const e of exampleInputs()) {
    const ep = await companyPack(e);
    out[exampleZip(e)] = ep.zip;
    for (const f of ep.files) out[`${exampleDir(e)}/${f.name}`] = f.data;
  }
  return { files: out, pack, companyPack: cp };
}

function examplesSection() {
  const ex = exampleInputs();
  const card = (e) => `<article class="example" id="example-${esc(e.slug)}"><h3>${esc(e.type)}: ${esc(e.name)}</h3>
<p class="fixed"><strong>What this company fixed first:</strong> ${esc(e.fixed_first)}</p>
<ul>${(e.risks || []).slice(0, 3).map((r) => `<li>${esc(r.text || r.title || '')}</li>`).join('')}</ul>
<p><a class="go quiet" href="/${exampleDir(e)}/exit-plan.pdf" title="Open the ${esc(e.type.toLowerCase())} example report (PDF)">Open the report (PDF)</a> <a href="/${exampleZip(e)}" download title="Download the whole ${esc(e.type.toLowerCase())} example pack (zip): PDF, register, CSVs, manifest">Download the pack (zip)</a></p></article>`;
  return `<section class="examples" id="examples"><h2>See one like yours</h2>
<p>Six more sample reports, one per type of company. Each company is invented and clearly marked; its findings are the real check of a small example site we built with the libraries and tags such a company often carries, every finding with its source.</p>
<nav class="picker" aria-label="Pick a type of company">${ex.map((e) => `<a href="#example-${esc(e.slug)}" title="Jump to the ${esc(e.type.toLowerCase())} example">${esc(e.type)}</a>`).join(' ')}</nav>
${ex.map(card).join('\n')}
</section>`;
}

// Row 6226: the tested fix recipes and their recorded results (data/fix-recipe-results.json via src/generated).
function recipesSection() {
  const R = RECIPE_RESULTS.recipes || {};
  const day = String(RECIPE_RESULTS.checked_at || '').slice(0, 10);
  const rt = RECIPE_RESULTS.runtimes || {};
  const kindWord = { browser: 'page in a real browser', node: 'Node.js project', python: 'Python project', php: 'PHP project', standin: 'local stand-in of the API' };
  const row = (r) => { const x = R[r.id] || { tried: 0, passed: 0, failed: 0 }; return `<tr><td><a href="#recipe-${esc(r.id)}" title="Read the ${esc(r.title)} recipe">${esc(r.title)}</a></td><td>${esc((r.proven_on || []).map((p) => kindWord[p.kind] || p.kind).join(', '))}</td><td>${x.tried}</td><td>${x.passed}</td><td>${x.failed}</td><td>${esc(r.time)}</td></tr>`; };
  const detail = (r) => { const x = R[r.id]; return `<details class="recipe" id="recipe-${esc(r.id)}"><summary title="Show the steps and the test for this fix">${esc(r.title)}</summary>
<p><strong>Before:</strong> <code>${esc(r.before)}</code></p>
<p><strong>After:</strong> <code>${esc(r.after)}</code></p>
<p><strong>What breaks:</strong></p><ul>${r.breaks.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
<p><strong>How to test:</strong> ${esc(r.how_to_test)}</p>
<p><strong>How long:</strong> ${esc(r.time)}</p>
<p><strong>Proven on:</strong> ${esc((r.proven_on || []).map((p) => p.project).join('; '))}.${x ? ` Worked on ${x.passed} of ${x.tried}.` : ' Not run yet.'}${x && x.legacy ? ' The old call still works for existing accounts, so only the new code is checked.' : ''}</p>
<p>${r.links.map((l) => `<a href="${esc(l)}" rel="noopener" title="Maintainer notes for this change">${esc(l.replace(/^https?:\/\//, ''))}</a>`).join(' · ')}</p></details>`; };
  const all = Object.values(R);
  return `<section class="recipes" id="recipes"><h2>Tested fix recipes</h2>
<p>For the findings we see most (old jQuery and Bootstrap, Python 3.8, Node 16 and 18, Universal Analytics, retired AI models, old Stripe, Twilio and Google calls), each recipe says what to change, what breaks, how to test it and how long it takes. Each one is proven on a test project: the project's own check must fail before the change and pass after it. The counts below come only from those runs, last on ${esc(day)} (${esc([rt.node && `Node ${rt.node}`, rt.python, rt.php, rt.browser].filter(Boolean).join(', '))}). Retired APIs are tested against a local stand-in that answers in the provider's documented format, not a live account. The packs and Fix-it pull requests quote these recipes.</p>
<div class="tablewrap"><table class="sample"><caption>${all.length} recipes: ${all.reduce((s, x) => s + x.tried, 0)} projects tried, ${all.reduce((s, x) => s + x.passed, 0)} passed, ${all.reduce((s, x) => s + x.failed, 0)} failed</caption>
<thead><tr><th scope="col">Recipe</th><th scope="col">Proven on</th><th scope="col">Tried</th><th scope="col">Passed</th><th scope="col">Failed</th><th scope="col">How long</th></tr></thead>
<tbody>${RECIPES.map(row).join('')}</tbody></table></div>
${RECIPES.map(detail).join('\n')}
</section>`;
}

export function exitPlanHtml() {
  const s = sampleInput();
  const opts = { generatedAt: s.result.checked_at, apiOptions: apiOptions(), packageReplacements: PACKAGE_REPLACEMENTS };
  const rows = registerRows(s.result, opts);
  const plans = exitPlans(rows);
  const n = { high: 0, medium: 0, low: 0 };
  for (const r of rows) n[r.suggested_criticality] += 1;
  const repoUrl = `https://github.com/${s.project.target}`;
  const top = rows.filter((r) => r.suggested_criticality === 'high').slice(0, 6).map((r) => `<tr><td>${esc(r.item)}${r.version ? ` ${esc(r.version)}` : ''}</td><td>${esc(r.status)}${r.end_date ? ` ${esc(r.end_date)}` : ''}</td><td>${esc(r.replacements.map((x) => x.name).join(', ') || 'none on record')}</td></tr>`).join('\n');
  const checked = s.result.checked_at.slice(0, 10);
  const zip = sampleZip(s);
  const c = companySampleInput();
  const cz = companyZip(c);
  const cd = companyDir(c);
  const companySection = reportHtml(companyModel(c), { zip: cz, dir: cd });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Exit-plan evidence pack: your third-party register and exit plans from your own code | Scriptsold</title>
<meta name="description" content="Turn a repository into a register of every outside API, package and runtime it depends on, with health, end dates and notice links, an exit plan for each critical one, and SHA-256 hashes that show nothing was changed. Free sample pack.">
<link rel="canonical" href="${URL_}">
<meta property="og:type" content="website">
<meta property="og:title" content="Exit-plan evidence pack">
<meta property="og:description" content="Your third-party register and exit plans, built from your own code, with a hash chain that shows nothing was changed.">
<meta property="og:url" content="${URL_}">
<link rel="stylesheet" href="/scan/styles.css">
<link rel="stylesheet" href="/${DIR}/exit-plan.css">
</head>
<body class="exitplan">
<a class="skip" href="#main-content" title="Skip to the page content">Skip to the page content</a>
<header class="bar"><div class="bar-in"><p class="brand"><a href="https://scriptsold.com/" title="Scriptsold home page">Scriptsold</a></p>
${mainNav('')}</div></header>
<main id="main-content">
<section class="hero">
<h1>Exit-plan evidence pack</h1>
<p class="lede">Regulated teams have to keep a register of the outside technology they depend on and an exit plan for the critical parts. Scriptsold already reads your code and knows which APIs, SDKs, packages and runtimes are ending. The pack turns that into evidence you can hand to an auditor.</p>
<p><a class="go" href="#company-sample" title="See the free ${esc(c.domain)} sample report below: risk score, top risks, critical items, tools to upgrade">See the ${esc(c.domain)} sample report</a> <a class="go quiet" href="/${cz}" download title="Download the free ${esc(c.domain)} sample report (zip): the PDF, CSV and JSON files and the hashes">Download it (zip)</a></p>
<p class="note">Evidence to support your own register and exit planning. It is not a statement that you comply with any rule.</p>
</section>
${companySection}
${examplesSection()}
${recipesSection()}
<section>
<h2>What is in the pack</h2>
<ul class="parts">
<li><strong>The register</strong> (register.csv and register.json): one line per outside API, service, package and runtime, with its version, status, end date and days left, the link to the notice, a suggested criticality with the reason, named replacements, and where it is used.</li>
<li><strong>Exit plans</strong> (exit-plan.pdf): one per critical item. When to leave, what to move to, and the steps: where it is used, the contract terms to check, the replacement to test, the switch-over and the way back. Owner, contract reference, last test and next review are left blank for your team to fill in and sign off.</li>
<li><strong>AI search readiness</strong> (company packs, ai-search files): whether the AI search crawlers may read the site, whether its pages say plainly what they are and who is behind them, each finding with the page, the line seen, why it matters and a fix ready to paste. It shows what AI search can read; nothing can promise an assistant will name you.</li>
<li><strong>Proof nothing was changed</strong> (manifest.json): the SHA-256 of every file, linked in a hash chain that ends in one pack hash. Change one byte and the pack hash changes. Keep the pack hash in your ticket or audit log; the next pack can name it, so your packs form one chain over time.</li>
</ul>
</section>
<section>
<h2>What it supports</h2>
<ul class="parts">
<li><strong>EU DORA</strong>: Article 28(3) asks financial entities to keep a register of information on their ICT third-party arrangements, marking those that support critical or important functions; Article 28(8) asks for exit strategies and exit plans for those services, documented, tested and reviewed. <a href="https://eur-lex.europa.eu/eli/reg/2022/2554/oj" title="Regulation (EU) 2022/2554 (DORA) on EUR-Lex">Read the regulation</a>. The register's own format is set by <a href="https://eur-lex.europa.eu/eli/reg_impl/2024/2956/oj" title="Commission Implementing Regulation (EU) 2024/2956 on EUR-Lex">Implementing Regulation (EU) 2024/2956</a>; the pack is input for it, not that template.</li>
<li><strong>SOC 2</strong>: criterion CC9.2, where an entity assesses and manages the risks from its vendors and business partners.</li>
<li><strong>ISO/IEC 27001:2022</strong>: the supplier controls in Annex A 5.19 to 5.23, including the supply chain of information and communication technology (5.21) and cloud services (5.23).</li>
</ul>
<p class="note">Your code shows what you depend on. It cannot show your contracts, your business functions or your other suppliers; those stay yours to add.</p>
</section>
<section>
<h2>A separate example for a code repository: ${esc(s.project.target)}</h2>
<p class="note">Not a company report. Teams with Pro or Team get this register for their own code; the company report above is what a $19 pack holds.</p>
<p>Built from the public repository <a href="${repoUrl}" title="The public repository the sample pack was built from">${esc(s.project.target)}</a>, checked ${checked}: ${rows.length} items, suggested criticality ${n.high} high, ${n.medium} medium and ${n.low} low, and ${plans.length} exit plan${plans.length === 1 ? '' : 's'}.</p>
<table class="sample"><caption>Critical items in the sample</caption><thead><tr><th scope="col">Item</th><th scope="col">Status</th><th scope="col">Replacements on record</th></tr></thead><tbody>
${top}
</tbody></table>
<p><a class="go quiet" href="/${zip}" download title="Download the code repository example (zip): register, exit plans, hashes">Download the code repository example (zip)</a> <a href="/${DIR}/sample/exit-plan.pdf" title="Open the sample exit plans (PDF)">exit-plan.pdf</a> · <a href="/${DIR}/sample/register.csv" title="Open the sample register (CSV)">register.csv</a> · <a href="/${DIR}/sample/manifest.json" title="Open the sample manifest with the SHA-256 hashes">manifest.json</a></p>
<p class="note">Pack format ${PACK_SCHEMA}. Each line links to the notice or registry entry it comes from.</p>
</section>
<section>
<h2>Make one for your code</h2>
<p>Save a repository, a website or a dependency file in <a href="/projects/" title="Your saved projects">Projects</a>, then press <em>Exit-plan pack</em> on it. Every new pack is built from the latest check. Packs for your own projects come with Pro and Team (<a href="/pricing" title="Prices and what each plan includes">see pricing</a>); the sample above is free, and a pack for one company is a one-off buy on its <a href="/doomsday" title="Check any company your stack depends on">Doomsday page</a>.</p>
</section>
</main>
<footer class="foot"><p><a href="/privacy" title="What Scriptsold collects and why">Privacy</a> · <a href="https://scriptsold.com/terms" title="The terms for using Scriptsold and its paid plans">Terms</a> · <a href="mailto:hello@scriptsold.com" title="Write to Scriptsold">hello@scriptsold.com</a></p></footer>
</body>
</html>
`;
}

export const EXIT_PLAN_CSS = REPORT_CSS + `.exitplan main{max-width:860px;margin:0 auto;padding:1.5rem 1rem 3rem}
.exitplan .hero h1{font-size:2rem;margin:.5rem 0}
.exitplan .lede{font-size:1.1rem;line-height:1.55}
.exitplan .note{color:#555;font-size:.92rem}
.exitplan .parts li{margin:.5rem 0;line-height:1.5}
.exitplan .go{display:inline-block;background:#1d4ed8;color:#fff;padding:.55rem 1rem;border-radius:6px;text-decoration:none;margin:.25rem .5rem .25rem 0}
.exitplan .go.quiet{background:#e5e7eb;color:#111}
.exitplan table.sample{border-collapse:collapse;width:100%;margin:1rem 0;font-size:.92rem}
.exitplan table.sample th,.exitplan table.sample td{border:1px solid #d1d5db;padding:.4rem .5rem;text-align:left;vertical-align:top}
.exitplan table.sample caption{text-align:left;font-weight:600;margin-bottom:.3rem}
/* row 6226: the six example reports and their picker */
.exitplan .picker{display:flex;flex-wrap:wrap;gap:.5rem;margin:1rem 0}.exitplan .picker a{border:1px solid #d1d5db;border-radius:999px;padding:.3rem .8rem;text-decoration:none}
.exitplan .example{border:1px solid #e5e7eb;border-radius:12px;padding:1rem 1.2rem;margin:1rem 0;scroll-margin-top:1rem}.exitplan .example:target{border-color:#f59e0b;box-shadow:0 0 0 3px #fde68a}
.exitplan .example h3{margin:.2rem 0 .5rem}.exitplan .example .fixed{background:#f9fafb;padding:.5rem .7rem;border-radius:8px}
.exitplan .tablewrap{overflow-x:auto}
.exitplan .recipe{border:1px solid #e5e7eb;border-radius:10px;padding:.5rem .9rem;margin:.5rem 0;scroll-margin-top:1rem}.exitplan .recipe summary{cursor:pointer;font-weight:600;padding:.2rem 0}
.exitplan .recipe code{white-space:pre-wrap;word-break:break-word;font-size:.88rem;background:#f3f4f6;padding:.1rem .3rem;border-radius:4px}.exitplan .recipe:target{border-color:#f59e0b}.exitplan .recipe a{overflow-wrap:anywhere}
.exitplan .foot{text-align:center;padding:1rem;color:#555}
`;

export function exitPlanAssets() {
  return { [`${DIR}.html`]: exitPlanHtml(), [`${DIR}/exit-plan.css`]: EXIT_PLAN_CSS };
}
