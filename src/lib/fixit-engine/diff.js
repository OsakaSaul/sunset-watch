// A unified diff of one file's change, for the Fix-it pull request text and the CLI's --fix preview (moved here from
// src/lib/fixit.js in row 6033 so the CLI can use it without the Fix-it plan code). Pure.
/** A unified diff of one change (line LCS, 3 lines of context), for the dry run and the report. GitHub shows its own. */
export function simpleDiff(path, before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) return `--- a/${path}\n+++ b/${path}\n(too large to show here)`;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push([' ', a[i], i, j]); i += 1; j += 1; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { ops.push(['+', b[j], i, j]); j += 1; }
    else { ops.push(['-', a[i], i, j]); i += 1; }
  }
  const out = [`--- a/${path}`, `+++ b/${path}`];
  const changed = ops.map((o, k) => (o[0] !== ' ' ? k : -1)).filter((k) => k >= 0);
  let k = 0;
  while (k < changed.length) {
    let start = Math.max(0, changed[k] - 3);
    let end = changed[k];
    while (k + 1 < changed.length && changed[k + 1] - end <= 7) { k += 1; end = changed[k]; }
    end = Math.min(ops.length - 1, end + 3);
    const h = ops.slice(start, end + 1);
    const aLen = h.filter((o) => o[0] !== '+').length;
    const bLen = h.filter((o) => o[0] !== '-').length;
    out.push(`@@ -${h[0][2] + 1},${aLen} +${h[0][3] + 1},${bLen} @@`);
    for (const o of h) out.push(`${o[0]}${o[1]}`);
    k += 1;
  }
  return out.join('\n');
}
