#!/usr/bin/env node
// The scriptsold command (the package's bin).
import { main } from './scriptsold.js';

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(`scriptsold: ${e?.message || e}`); process.exitCode = 2; });
