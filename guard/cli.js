#!/usr/bin/env node
// dead-api-guard: the command line. mcp | scan | check | init
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkApi } from './lib/lookup.js';
import { formatResult } from './lib/format.js';
import { installHook, DEFAULT_COMMAND } from './lib/hook.js';
import { report, scanFiles, scanStaged } from './lib/scan.js';
import { serve, VERSION } from './mcp.js';
const HELP = `dead-api-guard ${VERSION}: stop your AI from writing code against dead APIs.

  dead-api-guard mcp                       run the MCP server on stdin and stdout (tool: check_api)
  dead-api-guard scan --staged [--strict]  scan the staged files; --strict exits 1 when something is found
  dead-api-guard scan [--strict] <files>   scan files on disk
  dead-api-guard check <text>              look up a URL, SDK call, package or service name ("-" reads stdin)
  dead-api-guard init [--strict]           install the pre-commit hook in this repository

The data comes from official notices, read on the date shown with each notice.`;
export function parseArgs(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--command') { flags.command = argv[i + 1]; i += 1; } else if (a.startsWith('--')) flags[a.slice(2)] = true; else rest.push(a);
  }
  return { flags, rest };
}
export async function main(argv, io = { out: (s) => process.stdout.write(`${s}\n`), err: (s) => process.stderr.write(`${s}\n`) }) {
  const [cmd, ...args] = argv;
  const { flags, rest } = parseArgs(args);
  switch (cmd) {
    case 'mcp':
      await serve();
      return 0;
    case 'scan': {
      let result;
      try {
        result = flags.staged ? scanStaged() : scanFiles(rest);
      } catch {
        io.err('dead-api-guard: could not read the staged files (is this a git repository?). Nothing was blocked.');
        return flags.strict ? 1 : 0;
      }
      io.err(report(result, { strict: Boolean(flags.strict) }));
      return flags.strict && result.findings.length ? 1 : 0;
    }
    case 'check': {
      const input = rest[0] === '-' ? readFileSync(0, 'utf8') : rest.join(' ');
      if (!input.trim()) { io.err('Give a URL, an SDK call, a package or a service name.'); return 2; }
      const r = checkApi(input);
      io.out(flags.json ? JSON.stringify(r, null, 2) : formatResult(r));
      return 0;
    }
    case 'init': {
      const r = installHook({ strict: Boolean(flags.strict), command: flags.command || DEFAULT_COMMAND });
      (r.ok ? io.out : io.err)(r.message);
      return r.ok ? 0 : 1;
    }
    case 'version': case '--version': case '-v':
      io.out(VERSION);
      return 0;
    case undefined: case 'help': case '--help': case '-h':
      io.out(HELP);
      return cmd === undefined ? 2 : 0;
    default:
      io.err(`Unknown command "${cmd}".\n${HELP}`);
      return 2;
  }
}
// True when this file is the program being run, also when it is reached through a symlink or an npx shim.
const isEntry = () => {
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
};
if (isEntry()) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
