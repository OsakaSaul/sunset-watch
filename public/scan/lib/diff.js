// Row 7292, shared since row 7307: text to a unified diff, for the pages that write a finished change. Pure (tested).
export function lineStarts(text) { const s = [0]; for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) s.push(i + 1); return s; }
export const lineAt = (starts, pos) => { let a = 0; let b = starts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= pos) a = m; else b = m - 1; } return a; };

// A unified diff that "git apply" takes. rows: Map(line -> new text), added: [{ before, text }]
export function diffOf(path, text, rows, added) {
  const old = text.split('\n');
  const open = old[old.length - 1] !== '';   // no line break at the end of the file
  if (!open) old.pop();
  const ops = [];
  for (let i = 0; i <= old.length; i += 1) {
    for (const a of added) if (a.before === i) ops.push(['+', a.text]);
    if (i === old.length) break;
    if (rows.has(i)) ops.push(['-', old[i], i], ['+', rows.get(i), i]); else ops.push([' ', old[i], i]);
  }
  const hunks = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i][0] === ' ') continue;
    const last = hunks[hunks.length - 1];
    if (last && i - last.to <= 6) last.to = i; else hunks.push({ from: i, to: i });
  }
  let out = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`;
  for (const h of hunks) {
    const a = Math.max(0, h.from - 3);
    const b = Math.min(ops.length - 1, h.to + 3);
    const count = (from, to, skip) => { let n = 0; for (let i = from; i < to; i += 1) if (ops[i][0] !== skip) n += 1; return n; };
    const part = [count(0, a, '+'), count(a, b + 1, '+'), count(0, a, '-'), count(a, b + 1, '-')];
    out += `@@ -${part[1] ? part[0] + 1 : part[0]},${part[1]} +${part[3] ? part[2] + 1 : part[2]},${part[3]} @@\n`;
    for (let i = a; i <= b; i += 1) out += `${ops[i][0]}${ops[i][1]}\n${open && ops[i][2] === old.length - 1 ? '\\ No newline at end of file\n' : ''}`;
  }
  return out;
}
export const newFileDiff = (path, text) => { const l = text.replace(/\n$/, '').split('\n'); return `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${l.length} @@\n${l.map((x) => `+${x}\n`).join('')}`; };
