// Row 6568 (Scriptsold suite plan item 2): secret keys in a site's own JavaScript, and what the page's code tells about
// its Supabase or Firebase back end. Read only: it reads the page and the same-origin scripts the website scan has
// already fetched, and makes no request of its own. It never calls the site's database, never tries a key and never
// reads a path the page does not link. A key is never kept or shown in full: only its kind, its first characters
// (the public prefix, at most 8) and its last 4.
//
// exposureOf(sources) -> { secrets: [...], supabase: {...} | null, firebase: {...} | null, scripts_read }
//   sources = [{ kind: 'text', url, text }] as in src/api/site-scan.js

const OWASP = 'https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html';
const SUPA_KEYS = 'https://supabase.com/docs/guides/api/api-keys';
export const SUPA_RLS = 'https://supabase.com/docs/guides/database/postgres/row-level-security';
export const SUPA_ADVISOR = 'https://supabase.com/docs/guides/database/database-advisors';
export const FIREBASE_RULES = 'https://firebase.google.com/docs/rules';
export const FIREBASE_KEYS = 'https://firebase.google.com/docs/projects/api-keys';

// Secret key formats with a fixed prefix, so a hit is a key and not a word. pre = how many leading characters may be
// shown (the prefix that names the kind, never more than 8).
export const SECRET_RULES = [
  { id: 'stripe-secret', name: 'Stripe secret key', re: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}/g, pre: 8, url: 'https://docs.stripe.com/keys', where: 'the Stripe dashboard (Developers, API keys)' },
  { id: 'openai', name: 'OpenAI API key', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}T3BlbkFJ[A-Za-z0-9_-]{16,}|\bsk-proj-[A-Za-z0-9_-]{80,}/g, pre: 7, url: OWASP, where: 'the OpenAI dashboard (API keys)' },
  { id: 'anthropic', name: 'Anthropic API key', re: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{60,}/g, pre: 7, url: OWASP, where: 'the Anthropic Console (API keys)' },
  { id: 'aws', name: 'AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, pre: 4, url: OWASP, where: 'AWS IAM (the user\'s security credentials)' },
  { id: 'github', name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}|\bgithub_pat_[A-Za-z0-9_]{60,}/g, pre: 4, url: 'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/token-expiration-and-revocation', where: 'GitHub settings (Developer settings, tokens)' },
  { id: 'slack', name: 'Slack token', re: /\bxox[abprs]-[0-9A-Za-z-]{20,}/g, pre: 5, url: OWASP, where: 'the Slack app settings' },
  { id: 'sendgrid', name: 'SendGrid API key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g, pre: 3, url: OWASP, where: 'SendGrid settings (API keys)' },
  { id: 'resend', name: 'Resend API key', re: /\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{20,}/g, pre: 3, url: OWASP, where: 'the Resend dashboard (API keys)' },
  { id: 'replicate', name: 'Replicate API token', re: /\br8_[A-Za-z0-9]{37}\b/g, pre: 3, url: OWASP, where: 'Replicate account settings (API tokens)' },
  { id: 'groq', name: 'Groq API key', re: /\bgsk_[A-Za-z0-9]{48,}/g, pre: 4, url: OWASP, where: 'the Groq console (API keys)' },
  { id: 'supabase-secret', name: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{20,}/g, pre: 8, url: SUPA_KEYS, where: 'Supabase (Project settings, API keys)' },
  { id: 'private-key', name: 'private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g, pre: 0, url: OWASP, where: 'wherever that key was issued' },
];

export function mask(key, pre) {
  const k = String(key);
  if (!pre) return '-----BEGIN ... PRIVATE KEY----- (contents not shown)';
  return `${k.slice(0, Math.min(pre, 8))}...${k.slice(-4)}`;
}

// A JWT's payload, or null. Supabase's older keys are JWTs; role "service_role" bypasses every row level security rule.
export function jwtPayload(t) {
  const part = String(t).split('.')[1];
  if (!part) return null;
  try {
    const b = part.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b + '='.repeat((4 - (b.length % 4)) % 4)));
  } catch { return null; }
}

const short = (u) => { try { const x = new URL(u); return x.pathname.split('/').pop() || x.pathname; } catch { return String(u).slice(-60); } };
const uniq = (a) => [...new Set(a)];

export function exposureOf(sources = []) {
  const texts = sources.filter((s) => s && s.kind === 'text' && typeof s.text === 'string');
  const secrets = [];
  const seen = new Set();
  const add = (rule, key, url, extra = {}) => {
    const masked = extra.masked || mask(key, rule.pre);
    const k = `${rule.id}|${masked}`;
    if (seen.has(k)) return;
    seen.add(k);
    secrets.push({ id: rule.id, name: rule.name, masked, file: short(url), file_url: url, url: rule.url, where: rule.where, ...extra });
  };
  let supaRefs = [];
  let anon = false;
  let publishable = false;
  let tables = [];
  let rpcs = [];
  let buckets = [];
  let fb = null;
  for (const s of texts) {
    const t = s.text;
    for (const rule of SECRET_RULES) for (const m of t.matchAll(rule.re)) add(rule, m[0], s.url);
    // Supabase: the project address, its keys (JWT anon or service_role; sb_publishable_ / sb_secret_), and what the code reads
    supaRefs.push(...[...t.matchAll(/https:\/\/([a-z0-9]{20})\.supabase\.co\b/g)].map((m) => m[1]));
    if (/\bsb_publishable_[A-Za-z0-9_-]{20,}/.test(t)) publishable = true;
    for (const m of t.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g)) {
      const p = jwtPayload(m[0]);
      if (!p || p.iss !== 'supabase' && !/supabase/.test(String(p.iss || ''))) continue;
      if (p.role === 'anon') anon = true;
      if (p.role === 'service_role') add({ id: 'supabase-service-role', name: 'Supabase service_role key', pre: 3, url: SUPA_KEYS, where: 'Supabase (Project settings, API keys: roll the JWT secret or move to the new keys)' }, m[0], s.url, { masked: `eyJ... (role service_role) ...${m[0].slice(-4)}` });
      if (p.ref) supaRefs.push(String(p.ref));
    }
    if (/supabase/i.test(t)) {
      tables.push(...[...t.matchAll(/\.from\(\s*["'`]([A-Za-z_][A-Za-z0-9_]{0,62})["'`]\s*\)\s*\.\s*(?:select|insert|update|upsert|delete)\b/g)].map((m) => m[1]));
      rpcs.push(...[...t.matchAll(/\.rpc\(\s*["'`]([A-Za-z_][A-Za-z0-9_]{0,62})["'`]/g)].map((m) => m[1]));
      buckets.push(...[...t.matchAll(/storage\s*\.\s*from\(\s*["'`]([A-Za-z0-9_.-]{1,63})["'`]\s*\)/g)].map((m) => m[1]));
    }
    // Firebase: a web config (apiKey AIza..., authDomain or projectId) and which services the code uses
    const pid = /\bprojectId\s*:\s*["']([a-z0-9-]{4,40})["']/.exec(t);
    if (pid && /\bAIza[0-9A-Za-z_-]{35}\b/.test(t) && /firebase/i.test(t)) {
      fb = fb || { project: pid[1], firestore: false, rtdb: false, storage: false };
      if (/firestore/i.test(t)) fb.firestore = true;
      if (/firebaseio\.com|firebasedatabase\.app/.test(t)) fb.rtdb = true;
      if (/\bstorageBucket\s*:\s*["'][^"']+["']/.test(t) && /getStorage|firebasestorage/i.test(t)) fb.storage = true;
    }
  }
  supaRefs = uniq(supaRefs);
  const supabase = supaRefs.length || anon || publishable
    ? { project: supaRefs[0] || '', anon_key: anon || publishable, tables: uniq(tables).sort().slice(0, 40), rpcs: uniq(rpcs).sort().slice(0, 20), buckets: uniq(buckets).sort().slice(0, 10) }
    : null;
  return { secrets: secrets.slice(0, 20), supabase, firebase: fb, scripts_read: texts.length };
}
