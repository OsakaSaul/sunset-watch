// Row 6041: the Fix-it repair loop. After a Fix-it pull request opens, GitHub sends check_suite "completed" for its branch.
// Scriptsold reads the checks of the branch's head commit (Checks API). If one failed BECAUSE OF THIS CHANGE (the same
// check passed on the default branch commit the pull request started from), it reads that job's log and, when the error
// is one it knows a deterministic fix for, commits that fix to the SAME branch. At most MAX_REPAIRS follow-up commits per
// pull request, ever; then it stops and writes in the pull request what still fails. Never a loop: the count is stored
// (fixit_prs.repairs) before the next check run can start, and a pull request that reached the limit is never touched again.
// Writes: files on the Fix-it branch, and comments on that one pull request. guardWrite (fixit-github.js) enforces both.
import { redact } from './fixit-engine/redact.js';
import { BREAKING } from '../../public/scan/breaking.js';
import { pinsIn, lineOf } from './fixit-upgrade.js';

export const MAX_REPAIRS = 2;
const FAILED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

// ── Reading a log: pure ────────────────────────────────────────────────────────────────────────────────────────────
/** A runner's absolute path in a traceback -> the path in the repository. /home/runner/work/<repo>/<repo>/a/b.py -> a/b.py */
export function repoPath(p) {
  const s = String(p || '').replace(/\\/g, '/');
  const m = /\/work\/[^/]+\/[^/]+\/(.+)$/.exec(s) || /^\/(?:app|src|code|workspace)\/(.+)$/.exec(s);
  if (m) return m[1];
  return /^[^/][^:]*$/.test(s) ? s : null;
}

const tracebackFiles = (log) => [...new Set([...String(log).matchAll(/File "([^"]+\.py)", line \d+/g)].map((m) => repoPath(m[1])).filter((p) => p && !/site-packages|\/lib\/python\d/.test(p)))];

/**
 * The deterministic fix for a failing job's log, or null. -> { rule, why, paths: [repository paths to change],
 * apply(path, text) -> new text | null }. Only errors whose fix does exactly one known thing are listed here.
 */
export function diagnose(log, ctx = {}) {
  const text = String(log || '');
  // Python 3.12+: distutils is gone; setuptools brings a drop-in copy back for code (and old build scripts) that import it.
  if (/ModuleNotFoundError: No module named 'distutils'/.test(text) && ctx.paths?.includes('requirements.txt')) {
    return {
      rule: 'distutils', why: "Python 3.12 removed distutils: add setuptools, which provides it, to requirements.txt", paths: ['requirements.txt'],
      apply: (_p, t) => (/^\s*setuptools\b/im.test(t) ? null : `${t.replace(/\n*$/, '\n')}setuptools  # Scriptsold Fix-it: provides distutils on Python 3.12+\n`),
    };
  }
  // Python 3.10+: Mapping & co. only in collections.abc.
  if (/cannot import name '\w+' from 'collections'|module 'collections' has no attribute '\w+'/.test(text)) {
    const rule = BREAKING.python.find((b) => /collections\.abc/.test(b.what));
    const paths = tracebackFiles(text);
    if (paths.length) return { rule: 'collections-abc', why: 'Python 3.10 moved the abstract base classes to collections.abc', paths, apply: (_p, t) => rewrite(t, rule) };
  }
  if (/module 'base64' has no attribute '(en|de)codestring'/.test(text)) {
    const rule = BREAKING.python.find((b) => /encodestring/.test(b.what));
    const paths = tracebackFiles(text);
    if (paths.length) return { rule: 'base64', why: 'Python 3.9 removed base64.encodestring and decodestring', paths, apply: (_p, t) => rewrite(t, rule) };
  }
  // A package that needs a newer Node.js than the pins say: raise the pins to its minimum.
  const eng = /The engine "node" is incompatible with this module\. Expected version "([^"]+)"/.exec(text) || /Unsupported engine[\s\S]{0,200}?required: \{[^}]*node: '([^']+)'/.exec(text);
  if (eng) {
    const need = lineOf('nodejs', (/(\d+)/.exec(eng[1]) || [])[1]);
    if (need && ctx.pinPaths?.length) return { rule: 'node-engine', why: `a package needs Node.js ${need} or newer`, paths: ctx.pinPaths, apply: (p, t) => { const ps = pinsIn({ path: p, text: t }, 'nodejs', need); if (!ps.length) return null; const ls = t.split('\n'); for (const x of ps) ls[x.line] = x.text; return ls.join('\n'); } };
  }
  return null;
}

function rewrite(text, rule) {
  if (!rule?.fix) return null;
  let changed = false;
  const out = String(text).split('\n').flatMap((l) => { if (!rule.find.test(l)) return [l]; const f = rule.fix(l); if (f && f !== l) { changed = true; return f.split('\n'); } return [l]; });
  return changed ? (rule.post ? rule.post(out.join('\n')) : out.join('\n')) : null;
}

/**
 * What a failing job died of, comparable across commits: the last exception or "##[error]" line, without timestamps,
 * runner paths, versions in paths or line numbers. Two logs with the same signature failed the same way.
 */
export function errorSignature(log) {
  const lines = String(log || '').split('\n').map((l) => l.replace(/^\S+\t[^\t]*\t/, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').trim());
  const err = [...lines].reverse().find((l) => /^[\w.]*(Error|Exception)\b|^npm ERR!|^error\b/i.test(l) || (/^##\[error\]/.test(l) && !/Process completed with exit code/.test(l)));
  return err ? err.replace(/\/[^\s'"]+/g, '<path>').replace(/\bline \d+/g, 'line N').slice(0, 300) : null;
}

/** The last lines of a log that say what failed, secrets removed. */
export function failureLines(log, max = 15) {
  const lines = String(log || '').split('\n').map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').replace(/\x1b\[[0-9;]*m/g, ''));
  const errs = lines.filter((l) => /error|failed|exception|traceback|not found|cannot|unsupported|incompatible/i.test(l) && !/^##\[group\]/.test(l));
  const pick = (errs.length ? errs : lines.filter((l) => l.trim())).slice(-max);
  return redact(pick.join('\n')).code || pick.join('\n');
}

// ── The loop step: one check_suite "completed" ─────────────────────────────────────────────────────────────────────
const enc = (path) => String(path).split('/').map(encodeURIComponent).join('/');
function b64(text) { const bytes = new TextEncoder().encode(text); let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); }
function unb64(s) { const bin = atob(String(s || '').replace(/\n/g, '')); const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0)); return new TextDecoder().decode(bytes); }

async function checkRuns(gh, token, full, sha) {
  const r = await gh.call('GET', `/repos/${full}/commits/${sha}/check-runs?per_page=100&filter=latest`, { token });
  return r.status === 200 && Array.isArray(r.data?.check_runs) ? r.data.check_runs : null;
}

/**
 * One step of the loop for the pull request on `branch`. write(method, path, body) is guarded (fixit-github.js).
 * -> { state: 'none' | 'pending' | 'green' | 'base-fails' | 'repaired' | 'stopped', ... }
 */
export async function repairStep(ctx, gh, token, { full, branch, sha, write }) {
  const db = ctx.db;
  const row = await db.prepare('SELECT * FROM fixit_prs WHERE repo = ? AND branch = ?').bind(full.toLowerCase(), branch).first();
  if (!row || row.state !== 'open' || !row.number) return { state: 'none' };
  if (row.head_sha && row.head_sha !== sha) return { state: 'none', why: 'not the newest commit of the branch' };
  if (row.repair_note) return { state: 'none', why: 'already reported' };
  const runs = await checkRuns(gh, token, full, sha);
  if (!runs) return { state: 'pending', why: 'checks not readable' };
  if (runs.some((r) => r.status !== 'completed')) return { state: 'pending' };
  const failed = runs.filter((r) => FAILED.has(r.conclusion));
  const comment = async (body, note) => {
    await db.prepare('UPDATE fixit_prs SET repair_note = ? WHERE id = ?').bind(note, row.id).run();
    await write('POST', `/repos/${full}/issues/${row.number}/comments`, { body });
  };
  if (!failed.length) {
    if (row.repairs > 0) await comment(`Scriptsold Fix-it: the checks pass after ${row.repairs} follow-up commit${row.repairs === 1 ? '' : 's'} on this branch. Nothing else will be pushed here.`, 'green');
    return { state: 'green', repairs: row.repairs };
  }
  // Read the first failing job's log (GitHub Actions jobs only).
  const run = failed[0];
  const jobLog = async (id) => { const x = await gh.call('GET', `/repos/${full}/actions/jobs/${Number(id)}/logs`, { token, raw: true, accept: 'application/vnd.github+json' }); return x.status === 200 && typeof x.text === 'string' ? x.text.slice(-200000) : ''; };
  const log = await jobLog(run.id);
  // Failing the SAME WAY on the commit the pull request started from: not this change. Said once, nothing pushed. A check
  // that failed there for another reason (often the old runtime itself: the runner no longer has it) does not count.
  if (row.base_sha) {
    const baseRuns = await checkRuns(gh, token, full, row.base_sha);
    const baseRun = (baseRuns || []).find((r) => r.name === run.name && FAILED.has(r.conclusion));
    if (baseRun) {
      const baseLog = await jobLog(baseRun.id);
      const sig = errorSignature(log);
      if (!log || !baseLog || !sig || sig === errorSignature(baseLog)) {
        await comment(`Scriptsold Fix-it: "${run.name}" failed the same way on the commit this pull request started from${sig ? ` (${sig})` : ''}, so the failure is not from this change. Scriptsold pushes nothing more here.`, 'base-fails');
        return { state: 'base-fails' };
      }
    }
  }
  const stop = async (why) => {
    const lines = log ? failureLines(log) : '(the log could not be read)';
    await comment(`Scriptsold Fix-it stopped: ${why}\n\nStill failing: ${failed.map((r) => `"${r.name}"`).join(', ')}${run.html_url ? ` (${run.html_url})` : ''}\n\n\`\`\`\n${lines}\n\`\`\`\n\nThis needs a person. Scriptsold pushes nothing more to this branch.`, 'stopped');
    return { state: 'stopped', why, repairs: row.repairs };
  };
  if (row.repairs >= MAX_REPAIRS) return stop(`${MAX_REPAIRS} follow-up commits were made, the most it ever makes.`);
  if (!log) return stop('the failing job\'s log could not be read.');
  const tree = await gh.call('GET', `/repos/${full}/git/trees/${sha}?recursive=1`, { token });
  const paths = (tree.data?.tree || []).filter((t) => t.type === 'blob').map((t) => t.path);
  const pinPaths = paths.filter((p) => /(^|\/)(\.nvmrc|\.node-version|package\.json)$/.test(p) && !/node_modules/.test(p) || /^\.github\/workflows\/.+\.ya?ml$/.test(p) || /(^|\/)Dockerfile/i.test(p)).slice(0, 8);
  const d = diagnose(log, { paths, pinPaths });
  if (!d) return stop('the error is not one it knows a fix for.');
  // Count the attempt BEFORE writing, so a crash or a second event can never make a third.
  const n = row.repairs + 1;
  await db.prepare('UPDATE fixit_prs SET repairs = ? WHERE id = ? AND repairs = ?').bind(n, row.id, row.repairs).run();
  let head = sha;
  let wrote = 0;
  for (const p of d.paths.slice(0, 5)) {
    const cur = await gh.call('GET', `/repos/${full}/contents/${enc(p)}?ref=${encodeURIComponent(branch)}`, { token });
    if (cur.status !== 200 || !cur.data?.sha || typeof cur.data.content !== 'string') continue;
    const after = d.apply(p, unb64(cur.data.content));
    if (!after) continue;
    const put = await write('PUT', `/repos/${full}/contents/${enc(p)}`, { message: `Scriptsold Fix-it: follow-up ${n} of ${MAX_REPAIRS}: ${d.why}`, content: b64(after), sha: cur.data.sha, branch });
    if (put.status === 200 || put.status === 201) { wrote += 1; head = put.data?.commit?.sha || head; }
  }
  if (!wrote) return stop(`the known fix (${d.why}) found nothing to change.`);
  await db.prepare('UPDATE fixit_prs SET head_sha = ? WHERE id = ?').bind(head, row.id).run();
  return { state: 'repaired', rule: d.rule, repairs: n, files: wrote };
}
