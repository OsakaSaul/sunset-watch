// Reads the registry and the checked FoxAPIs links from the repository (or from the package, which has the same layout)
// and gives the pure functions of core.js. The only place the guard reads its data files.
import { readFileSync } from 'node:fs';
import { checkApi as coreCheck, makeData } from './core.js';
export * from './core.js';
let cached = null;
export function loadData() {
  if (cached) return cached;
  const read = (name) => JSON.parse(readFileSync(new URL(`../../data/${name}`, import.meta.url), 'utf8'));
  cached = makeData(read('registry.json'), read('foxapis-links.json'));
  return cached;
}
export function checkApi(input, data = loadData(), options) {
  return coreCheck(input, data, options);
}
