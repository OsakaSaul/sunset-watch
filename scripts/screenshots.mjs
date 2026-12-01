// Screenshots of the site in headless Microsoft Edge, and how many table rows fit in the first screen.
//
//   node scripts/screenshots.mjs                local copy of public/ (the API answers 404: pages show "signed out")
//   node scripts/screenshots.mjs --signed-in    the same, with a made-up signed-in visitor (you@example.com)
//   node scripts/screenshots.mjs --live         https://watch.scriptsold.com
//
// Edge is driven through the DevTools protocol with device emulation, because a headless window on Windows cannot be
// made narrower than about 500 px: a plain --window-size=390 lays the page out wider and crops it. Writes
// docs/screenshots/<page>-<width>.png (light) and <page>-<width>-dark.png, and prints the rows fully visible before any scrolling. Node 22 (WebSocket).
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from './layout-harness.mjs';
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SIZES = [[1440, 900, false], [390, 844, true]];
const SCHEMES = ['light', 'dark'];
const PAGES = [['home', '/'], ['manage', '/manage'], ['calendar', '/calendar/'], ['service', '/service/proxycurl/']];
const live = process.argv.includes('--live');
const port = 8096;
const debugPort = 9333;
const base = live ? 'https://watch.scriptsold.com' : `http://localhost:${port}`;
const out = join(process.cwd(), 'docs', 'screenshots');
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = live ? null : await serve(port, false, { demo: process.argv.includes('--signed-in') });
const edge = spawn(EDGE, ['--headless', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'edge-cdp-'))}`, 'about:blank'], { stdio: 'ignore' });
let target;
for (let i = 0; i < 50 && !target; i += 1) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* not up yet */ }
}
if (!target) { edge.kill(); if (server) server.close(); throw new Error('Edge did not start'); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
const send = (method, params = {}) => new Promise((resolve) => { const id = ++seq; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
await send('Page.enable');
const report = [];
for (const scheme of SCHEMES) for (const [w, h, mobile] of SIZES) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  for (const [name, path] of PAGES) {
    await send('Page.navigate', { url: `${base}${path}` });
    await sleep(1800);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
    writeFileSync(join(out, `${name}-${w}${scheme === 'dark' ? '-dark' : ''}.png`), Buffer.from(shot.result.data, 'base64'));
    if (scheme === 'dark') continue;
    const expr = `(() => { const rows = [...document.querySelectorAll('table.svc tbody tr')].filter((r) => r.offsetParent !== null);
      const vis = rows.filter((r) => r.getBoundingClientRect().bottom <= innerHeight + 0.5).length;
      const de = document.documentElement;
      return JSON.stringify({ vis, total: rows.length, row: rows[0] ? Math.round(rows[0].getBoundingClientRect().height) : 0, sideways: de.scrollWidth > de.clientWidth, width: de.clientWidth }); })()`;
    const r = JSON.parse((await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result.result.value);
    report.push(`${String(w).padStart(4)}x${h} ${name.padEnd(8)} ${r.total ? `${r.vis} of ${r.total} rows visible without scrolling, row ${r.row} px` : 'no table'}; scrolls sideways: ${r.sideways} (page width ${r.width})`);
  }
}
ws.close();
edge.kill();
if (server) server.close();
console.log(report.join('\n'));
console.log(`screenshots in ${out}`);
