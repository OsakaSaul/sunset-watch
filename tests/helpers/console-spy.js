// Captures everything written through console.* so a test can prove that no secret, address, token or
// request header was logged. Call restore() when done (use try/finally).
export function spyConsole() {
  const lines = [];
  const original = {};
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
    original[m] = console[m];
    console[m] = (...args) => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' '));
    };
  }
  return {
    lines,
    text: () => lines.join('\n'),
    restore() { for (const m of Object.keys(original)) console[m] = original[m]; },
  };
}
