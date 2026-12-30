// Migration guides (T9982): /migrate/<dead-api>-to-<replacement>/ and the /migrate/ hub.
// Everything comes from data/migrations.json (the code, the gotchas, the sources) and the registry entry (name, date,
// notice). A guide exists only where the vendor's own notice names the replacement and the after-code was checked
// against the replacement's docs. The page opens with the paste check (the same in-browser check as the home page,
// limited to this one API) and the watch link; nothing pasted leaves the browser.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, link, shell, SITE_NAME } from './site-pages.mjs';
import { longDate, rich } from './calendar.mjs';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let cache;
export const migrations = () => (cache ||= JSON.parse(readFileSync(join(root, 'data', 'migrations.json'), 'utf8')));
export const guideFile = (g) => `migrate/${g.slug}/index.html`;
export const guideHref = (g) => `/migrate/${g.slug}/`;
// Row 7292: pages that show the line in the visitor's own code and write the change.
const AUDIO = ['openai-tts-1', 'openai-tts-1-hd', 'openai-gpt-4o-mini-tts', 'openai-whisper-1', 'openai-gpt-4o-transcribe', 'openai-gpt-4o-mini-transcribe', 'openai-gpt-4o-mini-transcribe-2025-03-20', 'openai-gpt-4o-transcribe-diarize'];   // row 7306
const IMAGES = ['openai-gpt-image-2', 'openai-gpt-image-1', 'openai-gpt-image-1-mini', 'openai-gpt-image-1-5', 'openai-chatgpt-image-latest'];   // row 7310
const CHAT = ['openai-gpt-4o', 'openai-gpt-4o-mini', 'openai-gpt-4-1', 'openai-gpt-4-1-mini'];   // row 7307
const PATCH_PAGES = { 'firebase-dynamic-links': 'https://scriptsold.com/firebase-dynamic-links/', 'google-custom-search': 'https://scriptsold.com/google-custom-search/', ...Object.fromEntries(AUDIO.map((id) => [id, 'https://scriptsold.com/openai-tts-whisper/'])), ...Object.fromEntries(IMAGES.map((id) => [id, 'https://scriptsold.com/openai-gpt-image-2/'])), ...Object.fromEntries(CHAT.map((id) => [id, 'https://scriptsold.com/gpt-4o/'])), 'vertex-gemini-3-6-flash': 'https://scriptsold.com/gemini-flash-vertex/', 'vertex-gemini-3-7-flash': 'https://scriptsold.com/gemini-flash-vertex/' };   // the last two: row 7309
export const patchPageFor = (id) => PATCH_PAGES[id] || null;
export const guideFor = (id) => migrations().guides.find((g) => g.id === id) || null;
const apiOf = (reg, g) => {
  const a = reg.apis.find((x) => x.id === g.id);
  if (!a) throw new Error(`migrations.json: ${g.id} is not in the registry`);
  return a;
};
const when = (a) => (a.status === 'ended' ? `ended on ${longDate(a.date)}` : a.date ? `ends on ${longDate(a.date)}` : 'has no end date');
const codeBlock = (c) => `<h3>${esc(c.label)}</h3>\n<pre><code>${esc(c.code)}</code></pre>`;
function checkBox(a) {
  return `<h2>Does your code still call ${esc(a.name)}?</h2>
<p>Paste a file, a package.json or a requirements.txt. The check runs in your browser: nothing you paste is sent anywhere, and there is no sign-up.</p>
<div class="q"><label for="q" class="vh">Paste code to check for ${esc(a.name)}</label>
<textarea id="q" rows="4" spellcheck="false" autocomplete="off" placeholder="Paste code here (it stays in your browser)" title="Paste code to find calls to ${esc(a.name)}. Nothing you paste leaves your browser." aria-label="Paste code to check for ${esc(a.name)}: nothing you paste leaves your browser"></textarea></div>
<p id="q-result" class="q-result" data-api="${esc(a.id)}" aria-live="polite" tabindex="-1"></p>
<p class="actions">${link(`/#watch=${a.id}`, 'Warn me before the next one dies', `Get an email when ${a.name} or another API you use announces a shutdown`, 'class="btn"')}</p>`;
}
export function guidePage(reg, g) {
  const a = apiOf(reg, g);
  const facts = [
    ['Shutdown date', a.date ? `<time class="d" datetime="${esc(a.date)}">${esc(longDate(a.date))}</time>` : 'none published'],
    ['Replacement', esc(g.to)],
    ['Notice read on', `<time class="d" datetime="${esc(a.source.read_on)}">${esc(a.source.read_on)}</time>`],
  ];
  const parts = [
    `<p class="sub">${rich(g.lede)}</p>`,
    `<dl class="facts">\n${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('\n')}\n</dl>`,
    checkBox(a),
    ...(patchPageFor(a.id) ? [`<p>${link(patchPageFor(a.id), 'Find the line in your code and copy the change', 'Paste code or a repository: the line that calls it, and a finished change to copy')}</p>`] : []),
    `<h2>What breaks</h2>\n<ul>\n${g.breaks.map((s) => `<li>${rich(s)}</li>`).join('\n')}\n</ul>`,
    `<h2>Before</h2>\n${g.before.map(codeBlock).join('\n')}`,
    `<h2>After</h2>\n${g.after.map(codeBlock).join('\n')}`,
    `<p class="muted">${rich(g.tested)}</p>`,
    `<h2>Gotchas</h2>\n<ul>\n${g.gotchas.map((s) => `<li>${rich(s)}</li>`).join('\n')}\n</ul>`,
    `<h2>Sources</h2>\n<ul>\n${[{ label: `${a.name}: the notice`, url: a.source.url }, ...g.sources.filter((s) => s.url !== a.source.url)].map((s) => `<li>${link(s.url, s.label, `Open ${s.label}`, 'rel="noopener"')}</li>`).join('\n')}\n</ul>`,
    `<p class="actions">${link(`/calendar/${a.id}/`, 'Shutdown date and steps', `The ${a.name} shutdown page in the API Sunset Calendar`)} · ${link(`/service/${a.id}/`, 'Status and source', `${a.name}: status and dated source`)} · ${link('/migrate/', 'All migration guides', 'Every migration guide on Scriptsold')}</p>`,
  ];
  const heading = `Migrate from ${a.name} to ${g.to}`;
  const first = String(g.lede).split(/(?<=[.!?])\s/)[0].replace(/`/g, '');
  return shell({ title: `${heading}: code before and after | ${SITE_NAME}`, description: first, heading, body: parts.join('\n'), script: '/migrate.js' });
}
export function hubPage(reg) {
  const guides = migrations().guides;
  const withGuide = new Set(guides.map((g) => g.id));
  const pending = reg.apis.filter((a) => a.successor && !withGuide.has(a.id));
  const none = reg.apis.filter((a) => !a.successor && !withGuide.has(a.id)).length;
  const body = `<p class="sub">How to move off an API that is shutting down: what breaks, the code before and after, and what to watch for. Each guide cites the vendor's own notice, and the new code was checked against the replacement's own docs.</p>
<h2>Guides</h2>
<ul>
${guides.map((g) => { const a = apiOf(reg, g); return `<li>${link(guideHref(g), `${a.name} to ${g.to}`, `Migration guide: ${a.name} to ${g.to}`)}: ${esc(a.name)} ${esc(when(a))}.</li>`; }).join('\n')}
</ul>
<h2>Replacement named, no guide yet</h2>
<p>The notice names a replacement, but the code has not been checked yet. Each service page links the notice.</p>
<ul>
${pending.map((a) => `<li>${link(`/service/${a.id}/`, a.name, `${a.name}: status and dated source`)} to ${esc(a.successor.name)}: ${esc(when(a))}.</li>`).join('\n')}
</ul>
<p>The notices of the other ${none} watched APIs name no replacement, so there is nothing to migrate to that the vendor stands behind.</p>
<p class="actions">${link('/', 'Check your code', 'Paste code on the home page to find the watched APIs it calls')} · ${link('/calendar/', 'All announced shutdowns', 'The list of every announced API shutdown date')}</p>`;
  return shell({ title: `API migration guides: code before and after | ${SITE_NAME}`, description: 'How to move off an API that is shutting down, with the code before and after, from the vendor notices.', heading: 'API migration guides', body, script: '/header.js' });
}
export function migratePages(reg) {
  const out = { 'migrate/index.html': hubPage(reg) };
  for (const g of migrations().guides) out[guideFile(g)] = guidePage(reg, g);
  return out;
}
export const migrateFiles = () => ['migrate/index.html', ...migrations().guides.map(guideFile)];
