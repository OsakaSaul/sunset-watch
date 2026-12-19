// Row 5920: the Copy buttons on the Scriptsold home. Copies the snippet text; the button says Copied for 2 seconds.
for (const btn of document.querySelectorAll('button.copy[data-copy]')) {
  btn.addEventListener('click', async () => {
    const pre = document.getElementById(btn.dataset.copy);
    if (!pre) return;
    const label = btn.textContent;
    try {
      await navigator.clipboard.writeText(pre.textContent);
      btn.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(pre);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      btn.textContent = 'Selected: press Ctrl+C';
    }
    setTimeout(() => { btn.textContent = label; }, 2000);
  });
}
