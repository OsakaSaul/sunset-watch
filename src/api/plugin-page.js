// Row 6823: https://isitdead.scriptsold.com/plugin, the page behind the plugin's website link. It says what the plugin
// checks, what it leaves out, and what watching a project on Scriptsold adds. OpenAI lets a plugin link to a page that
// informs; it may not sell. So: no price and no checkout link here, only a link to the pricing page.
const ORIGIN = 'https://isitdead.scriptsold.com';
const TITLE = 'Is This API Dead? The Scriptsold plugin for ChatGPT, Codex and other assistants';
const DESC = 'What the Scriptsold plugin checks before your assistant writes code, what it does not check, and what a watched project on Scriptsold does after the chat is closed.';

const ROWS = [
  ['When it looks', 'When you or your assistant asks', 'By itself: once a week on Free, every day on Pro (websites weekly)'],
  ['What it reads', 'Up to 20 names, or one file, per question', 'A whole repository, a website or a set of dependency files'],
  ['How you hear of a new shutdown', 'You ask again', 'By email on every plan; Slack and webhook alerts on Pro'],
  ['The companies behind your APIs', 'No', 'Watched companies on every plan; weekly company records on Pro'],
  ['Fixing the code', 'Your assistant writes the change with you', 'Fix-it pull requests; for private GitHub repositories on Pro'],
  ['Papers for an audit', 'No', 'The exit-plan evidence pack for every project on Pro'],
];

export function pluginPageHtml() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${TITLE}</title><meta name="description" content="${DESC}"><link rel="canonical" href="${ORIGIN}/plugin">
<meta property="og:title" content="Is This API Dead? The Scriptsold plugin"><meta property="og:description" content="${DESC}">
<style>
body{font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:32px 20px;color:#1f2328;background:#fff}
h1{font-size:2rem;line-height:1.2;margin:0 0 10px}h2{font-size:1.25rem;margin:32px 0 8px}li{margin:4px 0}
.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:10px 12px;border-bottom:1px solid #d0d7de}
thead th{border-bottom:2px solid #1f2328}tbody th{font-weight:600;width:26%}code{background:#f6f8fa;padding:1px 5px;border-radius:4px;overflow-wrap:anywhere}
@media(max-width:600px){th,td{padding:8px 6px;font-size:.92rem;overflow-wrap:anywhere}}
footer{margin-top:40px;border-top:1px solid #d0d7de;padding-top:16px;color:#57606a;font-size:.92rem}a{color:#0969da}
</style></head><body>
<h1>Is this API dead? Ask before the code is written.</h1>
<p>An AI model learns from text up to a certain day. An API, a model or a package whose end was announced after that day still looks fine to it, so it writes code that is dead or about to be. The Scriptsold plugin gives your assistant today's answer first, with the date, the owner's own notice and what to use instead.</p>
<h2>What it checks</h2>
<ul>
<li><strong>Names, before the code is written.</strong> Up to 20 APIs, AI models, packages or runtime versions at once.</li>
<li><strong>One file.</strong> A code file or a dependency file such as package.json, requirements.txt or a Dockerfile, with line numbers.</li>
<li><strong>What ends soon.</strong> Everything on our list that ends in the days or months ahead, for all vendors or one.</li>
</ul>
<h2>What it does not do</h2>
<ul>
<li>It does not look for security holes or bugs.</li>
<li>Not on our list is not proof that something works. The answer says so every time.</li>
<li>It keeps nothing: the names and the file are read once in memory and not stored. Take keys and passwords out of a file before you share it.</li>
</ul>
<h2>What a watched project adds</h2>
<p>The plugin answers while you are in the chat. A shutdown announced next month is news it can only give you if you ask again. A project saved on Scriptsold is checked without you.</p>
<div class="wrap"><table>
<thead><tr><th scope="col"></th><th scope="col">The plugin</th><th scope="col">A watched project on Scriptsold</th></tr></thead>
<tbody>
${ROWS.map(([a, b, c]) => `<tr><th scope="row">${a}</th><td>${b}</td><td>${c}</td></tr>`).join('\n')}
</tbody></table></div>
<p>One watched project is free. <a href="https://scriptsold.com/scan/">Scan a repository</a> without an account, <a href="https://scriptsold.com/projects/">save it as a project</a>, or see <a href="https://scriptsold.com/pricing">what each plan includes</a>.</p>
<h2>Use it in any assistant</h2>
<p>The address is <code>${ORIGIN}/mcp/plugin</code> (Streamable HTTP, no key, no sign-in). Any assistant that takes an MCP address can use it. To check one name by hand, use <a href="${ORIGIN}/">the free check page</a>.</p>
<footer><p>Run by Scriptsold. Not affiliated with, endorsed by or sponsored by the services named in its answers. Questions: <a href="mailto:hello@scriptsold.com">hello@scriptsold.com</a>. <a href="https://watch.scriptsold.com/privacy#plugin">Privacy</a> · <a href="https://scriptsold.com/terms">Terms</a></p></footer>
</body></html>`;
}
