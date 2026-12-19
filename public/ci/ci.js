// scriptsold.com/ci/ tabs and copy buttons (row 5970). No data is sent anywhere.
const tabs = [...document.querySelectorAll('[role="tab"]')];
function show(tab, focus) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  }
  if (focus) tab.focus();
  history.replaceState(null, '', '#' + tab.id.slice(4));
}
for (const t of tabs) {
  t.addEventListener('click', () => show(t, false));
  t.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(t);
    if (e.key === 'ArrowRight') { e.preventDefault(); show(tabs[(i + 1) % tabs.length], true); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(tabs[(i - 1 + tabs.length) % tabs.length], true); }
  });
}
const start = tabs.find((t) => t.id === 'tab-' + location.hash.slice(1));
if (start) show(start, false);
for (const b of document.querySelectorAll('button.copy')) {
  b.addEventListener('click', async () => {
    const text = document.getElementById(b.dataset.copy).textContent;
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; }
    catch { const r = document.createRange(); r.selectNodeContents(document.getElementById(b.dataset.copy)); const s = getSelection(); s.removeAllRanges(); s.addRange(r); b.textContent = 'Selected: press Ctrl+C'; }
    setTimeout(() => { b.textContent = 'Copy'; }, 2000);
  });
}
