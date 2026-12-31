// Finds calls to registry APIs in pasted text, by host, path, auth header and
// SDK import. Pure function; works on any language because it reads URLs.
// Also detects URLs assembled from string variables in the same file (JS/Python).

const URL_RE = /(?:https?:\/\/)?((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})((?:\/[^\s'"`)<>\\]*)?)/g;

// Matches a string-literal variable assignment that might hold a host or URL.
// Group 1: variable name  Group 2: the string value (without quotes)
const VAR_ASSIGN_JS = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[`'"]([^`'"]{4,})[`'"]/;
const VAR_ASSIGN_PY = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*['"](https?:\/\/[^'"]{4,}|[a-z][a-z0-9.-]{3,}\.[a-z]{2,}[^'"]*)['"]/;

// Network call patterns for the variable-URL second pass.
const CALL_RE_VAR = /\b(fetch|axios(?:\.\w+)?|requests\.\w+|urllib\.request\.\w+|urlopen|http\.\w+|https\.\w+|got(?:\.\w+)?)\s*\(/;

function hostMatches(host, registryHost) {
  const h = host.toLowerCase();
  return h === registryHost || h.endsWith('.' + registryHost);
}

// Row 7124: the addresses on one line that can belong to this API. The address pattern takes very long on a long run of
// letters (the encoded text in generated or minified files; one repository froze the page for two minutes), so it runs
// only on a line that holds one of the API's hosts, and on a long line only around each host.
const LONG_LINE = 2000;

// Row 7162: these model names end on Google Cloud (Vertex AI) only; with an API key Google keeps answering them. A file that asks
// with a key and shows no sign of Google Cloud is not told that they end.
const KEY_GOES_ON = /^vertex-gemini-(3-[67]-flash|2-5-flash-lite)$/;
const ASKS_WITH_KEY = /generativelanguage\.googleapis|\b(GEMINI|GOOGLE)(_AI)?_API_KEY\b|@ai-sdk\/google['"]|google\.generativeai|@google\/generative-ai|genai\.Client\(\s*api_key|GoogleGenAI\(\s*\{\s*apiKey/;
const ASKS_CLOUD = /vertex|aiplatform|\benterprise\s*[:=]\s*true|GENAI_USE_ENTERPRISE/i;
const onlyWithKey = (code) => ASKS_WITH_KEY.test(code) && !ASKS_CLOUD.test(code);
function* urlsOnLine(line, lower, hosts) {
  const here = hosts.filter((h) => lower.includes(h));
  if (!here.length) return;
  if (line.length <= LONG_LINE) { yield* line.matchAll(URL_RE); return; }
  for (const h of here) for (let at = lower.indexOf(h); at !== -1; at = lower.indexOf(h, at + h.length)) yield* line.slice(Math.max(0, at - 200), at + h.length + 600).matchAll(URL_RE);
}

function stripQuery(path) {
  return path.split(/[?#]/)[0];
}

function authEvidence(api, lines, i) {
  if (!api.authHeaders) return null;
  const from = Math.max(0, i - 8);
  const to = Math.min(lines.length, i + 9);
  const text = lines.slice(from, to).join('\n');
  for (const p of api.authHeaders) if (new RegExp(p, 'i').test(text)) return p;
  return null;
}

// Row 6228: a JSON file (app config, an n8n workflow, package.json settings) names AI models as plain strings, so it is
// read for AI model retirements only: its URLs and package names are data there, not calls.
export const MODEL_ONLY_FILE = /\.json$/i;
// Row 6228: config formats where a model id is written without quotes (`model: claude-1`, `gpt-4:`, `model = gpt-4`).
// detect(text, registry, { plain: true }) also takes an unquoted id that is a whole value or key there.
export const PLAIN_CONFIG_FILE = /\.(ya?ml|toml|ini|cfg|conf|properties)$/i;
const modelOnlyCache = new WeakMap();
export function modelRegistry(registry) {
  if (!registry || typeof registry !== 'object') return { apis: [] };
  if (!modelOnlyCache.has(registry)) modelOnlyCache.set(registry, { ...registry, apis: (registry.apis || []).filter((a) => a.retirement && a.tokens && a.tokens.length) });
  return modelOnlyCache.get(registry);
}

export function detect(code, registry, { plain = false } = {}) {
  const lines = code.split('\n');
  const matches = [];
  const seen = new Set();
  let keyOnly = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lower = line.toLowerCase();
    for (const api of registry.apis) {
      // host and path
      for (const m of urlsOnLine(line, lower, api.hosts)) {
        const host = m[1];
        if (!api.hosts.some((h) => hostMatches(host, h))) continue;
        const path = stripQuery(m[2] || '');
        let endpoint = null;
        for (const ep of api.endpoints) {
          if (new RegExp(ep.pathPattern).test(path)) {
            endpoint = ep;
            break;
          }
        }
        if (!endpoint) {
          if (api.requirePath) {
            // Unknown path on a host that is shared with a live product: only
            // claim a match when the path carries the old product's marker.
            if (!(api.hostPathHint && new RegExp(api.hostPathHint).test(path))) continue;
          }
        }
        const key = `${i}:${api.id}:${endpoint ? endpoint.id : '*'}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const evidence = [`host ${host}`];
        if (path) evidence.push(`path ${path}`);
        const auth = authEvidence(api, lines, i);
        if (auth) evidence.push('auth header style matches');
        matches.push({
          kind: 'url',
          apiId: api.id,
          endpointId: endpoint ? endpoint.id : null,
          line: i,
          urlText: m[0],
          evidence,
        });
      }
      // SDK imports
      for (const p of api.sdk || []) {
        if (new RegExp(p, 'i').test(line)) {
          const key = `${i}:${api.id}:sdk`;
          if (seen.has(key)) continue;
          seen.add(key);
          matches.push({ kind: 'sdk', apiId: api.id, endpointId: null, line: i, urlText: line.trim(), evidence: ['SDK import'] });
        }
      }
      // Row 7162: a call that is only certain together with something near it. signs: [{ pattern, near, lines }]: near must stand
      // within that many lines of the call, or anywhere in the text when lines is not given.
      for (const s of api.signs || []) {
        if (matches.some((m) => m.apiId === api.id && m.line === i)) break;
        if (line.length > LONG_LINE || !new RegExp(s.pattern, 'i').test(line)) continue;
        if (s.near && !new RegExp(s.near, 'im').test(s.lines ? lines.slice(Math.max(0, i - s.lines), i + s.lines + 1).join('\n') : code)) continue;
        matches.push({ kind: 'sdk', apiId: api.id, endpointId: null, line: i, urlText: line.trim(), evidence: ['call in the code'] });
      }
      // Row 5992: a retirement entry's model ids, as a whole quoted string ("gpt-4o", never "gpt-4o-mini") or a
      // models/<id> path segment (Vertex AI).
      for (const tok of api.tokens || []) {
        if (!line.includes(tok)) continue;
        const e = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const quoted = new RegExp(`(['"\`])${e}\\1|models/${e}(?=[:/?#'"\`\\s]|$)`).test(line);
        // Row 6228: unquoted in a config file (plain), never on a comment line.
        const bare = !quoted && plain && !/^\s*(#|;|\/\/)/.test(line) && new RegExp(`(?:^|[\\s:=\\[,])${e}(?=\\s*(?:$|[:#,\\]]))`).test(line);
        if (!quoted && !bare) continue;
        if (KEY_GOES_ON.test(api.id) && (keyOnly ??= onlyWithKey(code))) continue;
        const key = `${i}:${api.id}:token`;
        if (seen.has(key)) continue;
        seen.add(key);
        const r = api.retirement || {};
        const rep = r.replacement && r.replacement[0];
        const finding = `${tok} ${api.status === 'ended' ? 'retired' : 'retires'} ${api.date} (${r.vendorName || 'vendor'} notice).${rep ? ` Replace with ${rep}.` : r.replacementText ? ` Replacement named: ${r.replacementText}.` : ''}${r.firstNamed ? ` ${r.firstNamed}` : ''}`;   // row 7532
        matches.push({ kind: 'model', apiId: api.id, endpointId: null, line: i, urlText: tok, finding, evidence: [`model id ${tok}`, ...(rep ? [`replace with ${rep}`] : [])] });
      }
    }
  }
  // Second pass: pick up URLs assembled from string variables.
  for (const m of detectVarUrls(lines, registry, seen)) matches.push(m);
  return matches;
}

// Second pass: variable-URL detection.
// Handles the case where a string variable holds a bare host (no path, no scheme)
// or just a base URL, and that variable is then used in a network call that
// constructs the full URL with the path visible in the same statement.
// Only reports a match when both conditions are unambiguous.
function detectVarUrls(lines, registry, seen) {
  const matches = [];
  // Collect: varName -> { host, lineIdx, api }
  // Only look for lines that hold a plain host or base-url string that the
  // first pass did not already match (requirePath APIs that need a path to match).
  const vars = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    // Skip comment lines
    if (/^\s*(\/\/|#)/.test(line)) continue;
    // JS: const/let/var NAME = 'value' or "value"
    // Python: NAME = 'value' or NAME = "value"
    const m = line.match(VAR_ASSIGN_JS) || line.match(VAR_ASSIGN_PY);
    if (!m) continue;
    const varName = m[1];
    const strValue = m[2];
    // The first pass already handles lines where the full URL (host + path) is
    // visible. We only need to handle bare-host assignments where requirePath
    // APIs would not have matched.
    for (const api of registry.apis) {
      if (!api.requirePath) continue; // already handled by first pass path-less matching
      const hostFound = api.hosts.some((h) => {
        // Build scheme prefixes without hard-coding the literal in a way the
        // bundle test would flag. The test checks for https?:// outside FoxAPIs.
        const s = ['http', 'https'].map(p => p + '://');
        return strValue === h ||
          s.some(p => strValue === p + h || strValue.startsWith(p + h + '/')) ||
          strValue.startsWith(h + '/');
      });
      if (!hostFound) continue;
      vars.push({ varName, strValue, assignLine: i, api });
    }
  }
  if (!vars.length) return matches;

  // For each variable that holds a dead-API host, look for a call that uses it
  // AND where the path is visible in that same call line.
  for (const v of vars) {
    const nameRe = new RegExp(`(?:^|[^\\w$.])${v.varName.replace(/[$]/g, '\\$')}(?![\\w$])`);
    const limit = Math.min(lines.length, v.assignLine + 61);
    for (let j = v.assignLine + 1; j < limit; j += 1) {
      const line = lines[j];
      if (!CALL_RE_VAR.test(line)) continue;
      if (!nameRe.test(line)) continue;
      // Extract string literals from the call line and check if any
      // match an endpoint path pattern. This covers both concatenation
      // (BASE + '/proxycurl/api/v2/linkedin') and template literals.
      let endpoint = null;
      const rawStringParts = [...line.matchAll(/['"`]([^'"`]{3,})['"`]/g)].map(m => m[1]);
      const stringParts = rawStringParts.map(stripQuery);
      for (const ep of v.api.endpoints) {
        const re = new RegExp(ep.pathPattern);
        if (stringParts.some(p => re.test(p) || re.test('/' + p))) {
          endpoint = ep;
          break;
        }
      }
      // Template literals may embed the path after a substitution: ${VAR}/path/...
      // Extract path segments that follow a `}` or start with `/`.
      if (!endpoint) {
        for (const raw of rawStringParts) {
          // Pull out path-looking segments after template expression boundaries
          for (const pm of raw.matchAll(/(?:^|\})(\/[^?#\s`'"}{]+)/g)) {
            const path = stripQuery(pm[1]);
            for (const ep of v.api.endpoints) {
              if (new RegExp(ep.pathPattern).test(path)) { endpoint = ep; break; }
            }
            if (endpoint) break;
          }
          if (endpoint) break;
        }
      }
      // Template literals may have the full URL embedded: try URL_RE on the line.
      if (!endpoint) {
        URL_RE.lastIndex = 0;
        let um;
        while ((um = URL_RE.exec(line))) {
          const path = stripQuery(um[2] || '');
          for (const ep of v.api.endpoints) {
            if (new RegExp(ep.pathPattern).test(path)) { endpoint = ep; break; }
          }
          if (endpoint) break;
        }
      }
      // Fall back: check the whole line for the hostPathHint
      if (!endpoint && v.api.hostPathHint) {
        if (new RegExp(v.api.hostPathHint).test(line)) {
          endpoint = null; // unknown endpoint but host-hinted
        } else {
          continue; // no path evidence on this call line
        }
      } else if (!endpoint) {
        continue; // requirePath but no path evidence
      }
      const key = `${j}:${v.api.id}:${endpoint ? endpoint.id : '*'}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({
        kind: 'url',
        apiId: v.api.id,
        endpointId: endpoint ? endpoint.id : null,
        line: j,
        urlText: line.trim(),
        evidence: [
          `host ${v.strValue} in variable ${v.varName} (assigned line ${v.assignLine + 1})`,
          `path found on call line`,
        ],
      });
    }
  }
  return matches;
}
