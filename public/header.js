// The script of pages that have nothing else to do: only the header (sign in, sign up, signed-in state).
import { boot } from './lib/api.js';
import { initHeader } from './lib/header.js';
export function init(doc, win) {
  return initHeader(doc, win);
}
boot(init);
