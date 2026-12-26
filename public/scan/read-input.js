// Row 6846: the Scan page has one box. This file decides what was typed: a repository address, a website address, or code
// (which includes every dependency file and SBOM). Pure text rules, nothing is fetched. The page says what it understood
// before the scan runs and offers the other reading.
import { AZ_HOST, BB_HOST } from './repo.js';
import { kindOf } from './manifests.js';

const GH_HOST = /^(git@github\.com:|(https?:\/\/)?([^@/\s]+@)?(www\.)?github\.com(\/|$))/i;
const GL_HOST = /^(git@gitlab\.com:|(https?:\/\/)?(www\.)?gitlab\.com(\/|$))/i;
const HOST_LINE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24}|xn--[a-z0-9-]{2,59})(?::\d{1,5})?(?:[/?#]\S*)?$/i;
// The last part of a file name or of a call ("app.py", "package.json", "console.log", "requests.get"): code, not a website.
const NOT_TLD = new Set(('json js mjs cjs jsx ts mts cts tsx py ipynb go rb lock txt html htm css scss less java kt kts php yml yaml xml toml gradle env ini cfg conf log get post put delete patch request '
  + 'fetch csv sql vue svelte sum mod lua dart swift scala rst bat exe dll environ path append join map filter length then catch parse stringify nvmrc dockerfile md').split(' '));
// "owner/repository", the short form GitHub itself uses.
const SHORT_REPO = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i;

// -> { kind: 'empty' | 'code' | 'repository' | 'website', value, file }   file: the dependency file kind, for code
export function readInput(text) {
  const raw = String(text || '');
  const t = raw.trim();
  if (!t) return { kind: 'empty', value: '', file: null };
  const code = () => ({ kind: 'code', value: raw, file: kindOf('', raw) });
  if (/\s/.test(t)) return code();
  if (GH_HOST.test(t) || GL_HOST.test(t) || BB_HOST.test(t) || AZ_HOST.test(t)) return { kind: 'repository', value: t, file: null };
  if (/^https?:\/\/[^\s/]/i.test(t) && !/["'`(){};]/.test(t)) return { kind: 'website', value: t, file: null };
  const m = HOST_LINE.exec(t);
  if (m && !/["'`(){};]/.test(t) && !NOT_TLD.has(m[1].toLowerCase())) return { kind: 'website', value: t, file: null };
  if (SHORT_REPO.test(t)) return { kind: 'repository', value: t, file: null };
  return code();
}

// What the page says before the scan runs, and the other reading it offers (null: nothing sensible to offer).
// natural: the kind the rules gave, when the visitor chose another one; the offer then leads back to it.
export function readingLine(r, natural = r.kind) {
  if (natural !== r.kind && r.kind !== 'empty') {
    const word = { repository: 'a public repository', website: 'a website', code: 'code' };
    return { text: `Reading this as ${word[r.kind]}.`, other: natural, offer: `Not right? Treat it as ${word[natural]}.` };
  }
  if (r.kind === 'repository') return { text: 'Reading this as a public repository.', other: 'code', offer: 'Not right? Treat it as code.' };
  if (r.kind === 'website') return { text: 'Reading this as a website.', other: 'code', offer: 'Not right? Treat it as code.' };
  if (r.kind !== 'code') return null;
  const oneWord = !/\s/.test(r.value.trim());
  return {
    text: r.file ? `Reading this as a dependency file (${r.file === 'sbom' ? 'SBOM' : r.file}).` : 'Reading this as code.',
    other: oneWord && /[a-z0-9]\.[a-z]/i.test(r.value) ? 'website' : null,
    offer: oneWord && /[a-z0-9]\.[a-z]/i.test(r.value) ? 'Not right? Treat it as a website.' : '',
  };
}
