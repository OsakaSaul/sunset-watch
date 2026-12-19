// robots.txt for ScriptsoldBot, the monthly notice-page checker (row 5970). RFC 9309:
//   - the group for "ScriptsoldBot" (or the old name "SunsetWatch") wins over "*"; no group means allowed
//   - the longest matching rule wins; Allow wins a tie; "*" matches anything, "$" ends the pattern
//   - robots.txt answering 4xx means no rules (allowed); 5xx, a network error or a timeout means complete disallow
// It is read once per site per check, capped at 64 KB.
export const BOT_TOKENS = ['scriptsoldbot', 'sunsetwatch'];
const MAX_ROBOTS_BYTES = 64 * 1024;

// The rules of the group that applies to us: [{ allow: boolean, path: string }].
export function rulesFor(text) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if (key === 'allow' || key === 'disallow') {
      lastWasAgent = false;
      if (!cur) continue;
      if (key === 'disallow' && val === '') continue; // "Disallow:" with nothing allows everything
      cur.rules.push({ allow: key === 'allow', path: val });
    } else {
      lastWasAgent = false;
    }
  }
  const ours = groups.filter((g) => g.agents.some((a) => BOT_TOKENS.some((t) => a === t || a.startsWith(`${t}/`))));
  const chosen = ours.length ? ours : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules);
}

function patternRegex(p) {
  const anchored = p.endsWith('$');
  const body = (anchored ? p.slice(0, -1) : p).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

// Whether the path (with its query) may be read under these rules.
export function allowedBy(rules, pathAndQuery) {
  let best = null;
  for (const r of rules) {
    if (!r.path.startsWith('/') && !r.path.startsWith('*')) continue;
    if (!patternRegex(r.path).test(pathAndQuery)) continue;
    const len = r.path.replace(/[*$]/g, '').length;
    if (!best || len > best.len || (len === best.len && r.allow && !best.allow)) best = { len, allow: r.allow };
  }
  return best ? best.allow : true;
}

// At most MAX_ROBOTS_BYTES of the answer; the rest is cancelled, never downloaded.
async function readCapped(res) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  while (size < MAX_ROBOTS_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
  }
  if (size >= MAX_ROBOTS_BYTES) await reader.cancel().catch(() => {});
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return new TextDecoder('utf-8').decode(all.subarray(0, MAX_ROBOTS_BYTES));
}

// The rules for one site: { rules } (an empty list allows everything), or { deny: why } when robots.txt cannot be read.
export async function fetchRobots(fetchImpl, origin, userAgent, timeoutMs = 5000) {
  let res;
  try {
    res = await fetchImpl(`${origin}/robots.txt`, { method: 'GET', redirect: 'follow', headers: { 'User-Agent': userAgent, Accept: 'text/plain,*/*' }, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return { deny: 'robots.txt did not answer, so the page was not read' };
  }
  if (res.status >= 400 && res.status < 500) { await res.body?.cancel().catch(() => {}); return { rules: [] }; }
  if (res.status < 200 || res.status >= 300) { await res.body?.cancel().catch(() => {}); return { deny: `robots.txt answered ${res.status}, so the page was not read` }; }
  try { return { rules: rulesFor(await readCapped(res)) }; } catch { return { deny: 'robots.txt could not be read, so the page was not read' }; }
}

// { allowed: true } or { allowed: false, why } for one address under a site's fetched robots.
export function judge(robots, url) {
  if (robots.deny) return { allowed: false, why: robots.deny };
  const u = new URL(url);
  return allowedBy(robots.rules, `${u.pathname}${u.search}`) ? { allowed: true } : { allowed: false, why: 'robots.txt asks ScriptsoldBot not to read this page' };
}
