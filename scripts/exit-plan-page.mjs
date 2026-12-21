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
import { PACKAGE_REPLACEMENTS } from '../src/generated/package-replacements.js';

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
  return JSON.parse(readFileSync(join(root, 'data', 'exit-plan-company-sample.json'), 'utf8'));
}
export const companyZip = (c) => `${DIR}/sample-${c.domain.replace(/[^a-z0-9.-]/g, '-')}.zip`;
export const companyDir = (c) => `${DIR}/${c.domain.replace(/[^a-z0-9.-]/g, '-')}`;
export async function companyPack(c) {
  return buildExitPack({ kind: 'vendor', name: `${c.domain} (sample)`, target: c.domain }, { checked_at: c.checked_at, items: c.items }, { generatedAt: c.checked_at, apiOptions: c.api_options || {}, audit: c.audit, risks: c.risks });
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
  return { files: out, pack, companyPack: cp };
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
  const csigns = (c.audit.neglect || []).filter((x) => x.sign).length;
  const companySection = `<section id="company-sample">
<h2>The company sample: ${esc(c.domain)}</h2>
<p>A pack for one company, as you get it from its <a href="/doomsday/${esc(c.domain)}" title="${esc(c.domain)} on the Doomsday Check">Doomsday page</a>. Checked ${esc(c.checked_at.slice(0, 10))}: business warning signs (${esc(c.doom.label)}, ${c.doom.n}), ${csigns} neglect sign${csigns === 1 ? '' : 's'}, ${c.audit.tools.length} outside tool${c.audit.tools.length === 1 ? '' : 's'} with a switch plan. The report opens with the top risks:</p>
<table class="sample"><caption>Top risks in the ${esc(c.domain)} sample</caption><thead><tr><th scope="col">#</th><th scope="col">Risk</th><th scope="col">Source</th></tr></thead><tbody>
${c.risks.map((r, k) => `<tr><td>${k + 1}</td><td>${esc(r.text)}</td><td>${r.url ? `<a href="${esc(r.url)}" rel="noopener nofollow" title="Where this comes from">link</a>` : ''}</td></tr>`).join('\n')}
</tbody></table>
<p><a class="go" href="/${cz}" download title="Download the free company sample pack (zip): report PDF, neglect signs, tool stack, register, hashes">Download the ${esc(c.domain)} sample pack</a> <a href="/${cd}/exit-plan.pdf" title="Open the sample report (PDF)">exit-plan.pdf</a> · <a href="/${cd}/neglect-signs.csv" title="Open the sample neglect signs (CSV)">neglect-signs.csv</a> · <a href="/${cd}/tool-stack.csv" title="Open the sample tool stack and switch plan (CSV)">tool-stack.csv</a> · <a href="/${cd}/manifest.json" title="Open the sample manifest with the SHA-256 hashes">manifest.json</a></p>
</section>`;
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
<nav aria-label="Main"><ul><li><a href="/scan/" title="Scan code, dependency files, a repository or a website">Scan</a></li><li><a href="/prescience" title="What in your code dies first, and when">Prescience</a></li><li><a href="/projects/" title="Your saved projects, checked every week">Projects</a></li></ul></nav></div></header>
<main id="main-content">
<section class="hero">
<h1>Exit-plan evidence pack</h1>
<p class="lede">Regulated teams have to keep a register of the outside technology they depend on and an exit plan for the critical parts. Scriptsold already reads your code and knows which APIs, SDKs, packages and runtimes are ending. The pack turns that into evidence you can hand to an auditor.</p>
<p><a class="go" href="/${zip}" download title="Download the free sample pack (zip): register, exit plans, hashes">Download the free sample pack</a> <a class="go quiet" href="/projects/" title="Save your repository as a project, then download its pack from Projects (Pro and Team)">Make one for my code</a></p>
<p class="note">Evidence to support your own register and exit planning. It is not a statement that you comply with any rule.</p>
</section>
<section>
<h2>What is in the pack</h2>
<ul class="parts">
<li><strong>The register</strong> (register.csv and register.json): one line per outside API, service, package and runtime, with its version, status, end date and days left, the link to the notice, a suggested criticality with the reason, named replacements, and where it is used.</li>
<li><strong>Exit plans</strong> (exit-plan.pdf): one per critical item. When to leave, what to move to, and the steps: where it is used, the contract terms to check, the replacement to test, the switch-over and the way back. Owner, contract reference, last test and next review are left blank for your team to fill in and sign off.</li>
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
${companySection}
<section>
<h2>The sample for code: ${esc(s.project.target)}</h2>
<p>Built from the public repository <a href="${repoUrl}" title="The public repository the sample pack was built from">${esc(s.project.target)}</a>, checked ${checked}: ${rows.length} items, suggested criticality ${n.high} high, ${n.medium} medium and ${n.low} low, and ${plans.length} exit plan${plans.length === 1 ? '' : 's'}.</p>
<table class="sample"><caption>Critical items in the sample</caption><thead><tr><th scope="col">Item</th><th scope="col">Status</th><th scope="col">Replacements on record</th></tr></thead><tbody>
${top}
</tbody></table>
<p><a class="go" href="/${zip}" download title="Download the free sample pack (zip)">Download the sample pack (zip)</a> <a href="/${DIR}/sample/exit-plan.pdf" title="Open the sample exit plans (PDF)">exit-plan.pdf</a> · <a href="/${DIR}/sample/register.csv" title="Open the sample register (CSV)">register.csv</a> · <a href="/${DIR}/sample/manifest.json" title="Open the sample manifest with the SHA-256 hashes">manifest.json</a></p>
<p class="note">Pack format ${PACK_SCHEMA}. Each line links to the notice or registry entry it comes from.</p>
</section>
<section>
<h2>Make one for your code</h2>
<p>Save a repository, a website or a dependency file in <a href="/projects/" title="Your saved projects">Projects</a>, then press <em>Exit-plan pack</em> on it. Every new pack is built from the latest check. Packs for your own projects come with Pro and Team (<a href="/pricing" title="Prices and what each plan includes">see pricing</a>); the sample above is free, and a pack for one company is a one-off buy on its <a href="/doomsday" title="Check any company your stack depends on">Doomsday page</a>.</p>
</section>
</main>
<footer class="foot"><p><a href="/privacy" title="What Scriptsold collects and why">Privacy</a> · <a href="mailto:hello@scriptsold.com" title="Write to Scriptsold">hello@scriptsold.com</a></p></footer>
</body>
</html>
`;
}

export const EXIT_PLAN_CSS = `.exitplan main{max-width:860px;margin:0 auto;padding:1.5rem 1rem 3rem}
.exitplan .hero h1{font-size:2rem;margin:.5rem 0}
.exitplan .lede{font-size:1.1rem;line-height:1.55}
.exitplan .note{color:#555;font-size:.92rem}
.exitplan .parts li{margin:.5rem 0;line-height:1.5}
.exitplan .go{display:inline-block;background:#1d4ed8;color:#fff;padding:.55rem 1rem;border-radius:6px;text-decoration:none;margin:.25rem .5rem .25rem 0}
.exitplan .go.quiet{background:#e5e7eb;color:#111}
.exitplan table.sample{border-collapse:collapse;width:100%;margin:1rem 0;font-size:.92rem}
.exitplan table.sample th,.exitplan table.sample td{border:1px solid #d1d5db;padding:.4rem .5rem;text-align:left;vertical-align:top}
.exitplan table.sample caption{text-align:left;font-weight:600;margin-bottom:.3rem}
.exitplan .foot{text-align:center;padding:1rem;color:#555}
`;

export function exitPlanAssets() {
  return { [`${DIR}.html`]: exitPlanHtml(), [`${DIR}/exit-plan.css`]: EXIT_PLAN_CSS };
}
