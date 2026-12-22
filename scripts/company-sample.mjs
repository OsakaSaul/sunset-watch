// Row 6194: one-off. Builds the input of the free COMPANY sample pack (scriptsold.com/exit-plan, and "See a sample pack" on
// /doomsday) from one company's live dossier: the stored Doomsday rows are read from the production database (wrangler,
// read-only SELECTs) and the site audit is run now, as the Worker runs it. Writes data/exit-plan-company-sample.json;
// scripts/exit-plan-page.mjs turns it into public/exit-plan/sample-<domain>.zip and public/exit-plan/<domain>/*.
// Usage (Node 22, wrangler logged in): node scripts/company-sample.mjs ritekit.com
// Row 6226: --example <slug> writes data/exit-plan-examples/<slug>.json for an invented example company (its own small site
// on a scriptsold preview address); the label and type come from data/exit-plan-examples/examples.json.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { doomOf } from '../src/api/doomsday.js';
import { companyItems } from '../src/api/billing.js';
import { auditSite, flagTools, topRisks } from '../src/lib/site-audit.js';
import { REGISTRY } from '../src/generated/registry.js';

const domain = process.argv[2];
const exIdx = process.argv.indexOf('--example');
const example = exIdx > 0 ? process.argv[exIdx + 1] : null;
if (!domain) { console.error('usage: node scripts/company-sample.mjs <domain>'); process.exit(2); }
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
function query(sql, args) {
  if (!/^\s*SELECT\b/i.test(sql)) return { results: [] };   // read-only: anything else is skipped
  let i = 0;
  const text = sql.replace(/\?/g, () => lit(args[i++]));
  const r = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--remote', '--json', '--command', text], { encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' }, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`wrangler: ${(r.stderr || r.stdout).slice(0, 300)}`);
  return { results: JSON.parse(r.stdout)[0].results };
}
const db = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; }, all: async () => query(sql, st.args), first: async () => query(sql, st.args).results[0] || null, run: async () => ({}) }; return st; } };
const ctx = { env: {}, now: () => Date.now(), fetch: (...a) => fetch(...a), registry: REGISTRY, db };

const d = await doomOf(ctx, domain);
const audit = await auditSite(ctx, domain, { name: (!example && process.argv[3]) || null });
audit.tools = await flagTools(ctx, audit.tools, REGISTRY);
const out = {
  ...(example ? { example } : {}),
  about: example ? `Row 6226: an invented example company (${example}); the findings are the real check of its example site ${domain}, made by scripts/company-sample.mjs.` : `Row 6194: the stored check behind the free company sample pack on scriptsold.com/exit-plan, made by scripts/company-sample.mjs from ${domain}'s live dossier (Saul OK'd ritekit.com as the sample).`,
  domain, name: d.name, checked_at: audit.checked_at,
  doom: { tier: d.doom.tier, label: d.doom.label, n: d.doom.n, findings: d.doom.findings, checked: d.doom.checked },
  graveyard: d.graveyard, items: companyItems(d),
  api_options: Object.fromEntries((d.graveyard || []).map((a) => [a.id, a.options || []])),
  audit, risks: topRisks({ doom: d.doom, graveyard: d.graveyard, audit }),
};
writeFileSync(new URL(example ? `../data/exit-plan-examples/${example}.json` : '../data/exit-plan-company-sample.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(domain, d.doom.label, `${d.doom.n} signs`, `${audit.neglect.length} neglect findings`, `${audit.tools.length} tools`, `${out.risks.length} top risks`);
