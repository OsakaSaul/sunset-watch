// A migration guide: the paste box checks for the one API the guide is about. The check is the home page's check
// (paste.js); this file only reads the answer. Nothing typed or pasted is sent, and the result is shown as text.
import { analyseField, fieldMode, fitField, onFieldInput } from './paste.js';
import { boot, loadJson } from './lib/api.js';
import { initHeader } from './lib/header.js';
export function init(doc, win) {
  if (win && win.fetch) initHeader(doc, win);
  const result = doc.getElementById('q-result');
  if (!result) return;
  const id = result.getAttribute('data-api');
  let registry = null;
  const reg = async () => (registry ||= await loadJson(win, '/registry.json'));
  const say = (text) => { result.textContent = text; };
  onFieldInput(doc, async () => {
    const mode = fieldMode(doc);
    fitField(doc, mode);
    if (mode === 'empty') { say(''); return; }
    let r;
    try { r = await reg(); } catch { say('The list could not be loaded. Check your connection and try again.'); return; }
    const hit = analyseField(doc, r).matches.find((m) => m.id === id);
    if (hit) say(`Yes: ${hit.name} is called here (${hit.reasons.join('; ')}). The before and after code is below.`);
    else say(`No call to this API found in what you pasted. That does not prove it is not used elsewhere: check the rest of your code too.`);
  });
}
boot(init);
