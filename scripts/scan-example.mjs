// Row 6846: the finished example that stands under the Scan box until the visitor scans something of his own. Made on every
// build by the page's own parts (the detector, the risk score, the replacement table) from public/scan/example.json and the
// registry, so it can never say something the scan itself would not.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detect } from '../public/scan/engine/detect.js';
import { riskScore, pageItems } from '../public/scan/score.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (...p) => JSON.parse(readFileSync(join(root, ...p), 'utf8'));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

export function exampleHtml(registry) {
  const { code } = json('public', 'scan', 'example.json');
  const hits = detect(code, registry);
  const api = registry.apis.find((a) => a.id === hits[0]?.apiId);
  const ep = json('public', 'scan', 'engine', 'resurrect-registry.json').apis.find((a) => a.id === api?.id)?.endpoints.find((e) => e.id === hits[0].endpointId);
  if (!api || api.status !== 'ended' || !ep?.mapping || new Set(hits.map((h) => h.apiId)).size !== 1) throw new Error('scan-example: the example no longer finds one ended API with a replacement');
  const line = Number(hits[0].line) + 1;
  const risk = riskScore(pageItems({ apis: [api], dep: null, vul: null, manifests: [], names: {} }));
  const fields = ep.mapping.result.fieldMap;
  const back = fields.filter((f) => f.rule !== 'null').length;
  const to = ep.mapping.foxapis;
  return `<section id="example" class="finding example" aria-labelledby="example-h">
<h2 id="example-h">Example: a script that calls an API that shut down on ${longDate(api.date)}.</h2>
<p class="ex-line"><strong class="risk-score">Risk score ${risk.score}/100</strong> <span class="muted">(100 = nothing to fix)</span></p>
<div class="finding-head"><h3>${esc(api.name)}</h3><span class="st st-ended" title="The vendor shut this down.">Ended</span><a href="${esc(api.source.url)}" target="_blank" rel="noopener" title="Open the vendor's own notice in a new tab" aria-label="Vendor notice for ${esc(api.name)}, opens in a new tab">Vendor notice</a></div>
<p class="ex-label">Found on line ${line}</p>
<pre class="code"><code>${esc(code.split('\n')[line - 1].trim())}</code></pre>
<p class="ex-label">What replaces it</p>
<p class="ex-line"><span class="mono">${esc(to.method)} ${esc(to.path)}</span> at FoxAPIs. ${back} of the ${fields.length} old fields come back; the scan names the other ${fields.length - back} and says why, and writes the new call in JavaScript, Python and curl.</p>
<p><button type="button" class="btn-quiet" id="example-btn" title="Run this example here and see everything the scan shows" aria-label="See the whole example result: run this example here">See the whole example result</button></p>
</section>`;
}

export function withExample(html, registry) {
  const re = /(<!-- example:start[^>]*-->\n)[\s\S]*?(<!-- example:end -->)/;
  if (!re.test(html)) throw new Error('scan-example: the example markers are missing in public/scan/index.html');
  return html.replace(re, (_, a, b) => `${a}${exampleHtml(registry)}\n${b}`);
}
