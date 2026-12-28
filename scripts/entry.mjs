// Add or update a watched service. Run by the maintainer, never by the Worker.
//
//   node scripts/entry.mjs add --id <id> --name "<name>" --status ended|scheduled|moved [--date YYYY-MM-DD]
//        --summary "<what the source says>" --source <https url> --read-on YYYY-MM-DD --quote "<verbatim text from the notice>"
//        [--hosts a.com,b.com] [--npm name,name] [--pypi name,name] [--replacement-url <https url>] [--replacement-note "<text>"]
//        [--override "<why the page cannot show the notice to this tool>"] [--dry-run]
//   node scripts/entry.mjs update <id> --source <url> --read-on YYYY-MM-DD --quote "<text>" [--status ...] [--date ...] [--summary "..."]
//        [--override "<reason>"] [--dry-run]
//   node scripts/entry.mjs check
//
// The tool fetches the source with the same code as the monthly re-check, says whether the quote is in the page, refuses a
// page that cannot be read unless --override gives the reason (stored with the entry), validates the whole registry, and
// writes data/registry.json in the canonical format. The change reaches the site with `npm run deploy`: the Worker's
// first tick after it runs sync and records the change events that alerts are made from.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addEntry, checkEntries, EntryError, updateEntry } from './entry-core.mjs';
import { build } from './build-site.mjs';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'data', 'registry.json');
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key === 'dry-run') out['dry-run'] = true;
      else { out[key] = argv[i + 1]; i += 1; }
    } else out._.push(a);
  }
  return out;
}
// --input <file.json> supplies the whole input object (the long fields: breaks, steps, successor, endpoints); flags override it
export function readInputFile(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
const list = (s) => (s ? String(s).split(',').map((x) => x.trim()).filter(Boolean) : undefined);
export function inputFromArgs(a) {
  const packages = a.npm || a.pypi ? { ...(a.npm ? { npm: list(a.npm) } : {}), ...(a.pypi ? { pypi: list(a.pypi) } : {}) } : undefined;
  return {
    id: a.id,
    name: a.name,
    status: a.status,
    date: a.date,
    summary: a.summary,
    source: { url: a.source, read_on: a['read-on'] },
    quote: a.quote,
    hosts: list(a.hosts),
    packages,
    replacement_url: a['replacement-url'],
    replacement_note: a['replacement-note'],
  };
}
async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  const registry = JSON.parse(readFileSync(file, 'utf8'));
  if (cmd === 'check') {
    const r = checkEntries(registry);
    for (const w of r.warnings) console.log(`warning  ${w}`);
    for (const p of r.problems) console.log(`PROBLEM  ${p}`);
    console.log(`${registry.apis.length} entries, ${r.problems.length} problems, ${r.warnings.length} warnings`);
    process.exitCode = r.problems.length ? 1 : 0;
    return;
  }
  const opts = { fetch: (url, init) => fetch(url, init), override: args.override || null };
  let result;
  if (cmd === 'add') {
    const fromFile = args.input ? readInputFile(args.input) : {};
    const fromFlags = Object.fromEntries(Object.entries(inputFromArgs(args)).filter(([, v]) => v !== undefined && !(v && v.url === undefined && v.read_on === undefined && typeof v === 'object' && !Array.isArray(v) && 'url' in v)));
    result = await addEntry(registry, { ...fromFile, ...fromFlags, source: { ...(fromFile.source || {}), ...(args.source ? { url: args.source } : {}), ...(args['read-on'] ? { read_on: args['read-on'] } : {}) } }, opts);
  }
  else if (cmd === 'update') {
    const id = args._[0];
    const changes = args.input ? readInputFile(args.input) : { status: args.status, date: args.date, summary: args.summary, source: { url: args.source, read_on: args['read-on'] }, quote: args.quote };   // --input: row 7189
    result = await updateEntry(registry, id, changes, opts);
  } else {
    console.log('Usage: node scripts/entry.mjs add|update|check (see the top of this file)');
    process.exitCode = 2;
    return;
  }
  const { report } = result;
  console.log(`source: ${report.reached ? `HTTP ${report.status}` : 'not reached'}; quote ${report.quoteFound === null ? 'not checked' : report.quoteFound ? 'found in the page' : 'NOT found in the page'}`);
  for (const w of result.warnings) console.log(`warning  ${w}`);
  if (args['dry-run']) { console.log('dry run: nothing was written.'); return; }
  writeFileSync(file, result.text);
  build();
  console.log(`wrote data/registry.json (${result.registry.apis.length} entries) and rebuilt the generated files. Run npm test, then npm run deploy.`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    if (e instanceof EntryError) { for (const p of e.problems) console.error(p); process.exitCode = 1; } else { console.error('Unexpected error:', e && e.message); process.exitCode = 1; }
  });
}
