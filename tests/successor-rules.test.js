// Row 6033: vendor-successor rewrite rules. Each rule has before/after fixtures (JavaScript and Python for an address
// rule, a workflow file for a line rule) in tests/fixtures/successor-rules/<api>.<lang>.before.txt / .after.txt.
// The engine runs exactly as Fix-it runs it (language detected, one API at a time), and planFix must agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../src/generated/registry.js';
import { RULES } from '../src/lib/fixit-engine/successor-rules.js';
import { successorRule, applySuccessor } from '../src/lib/fixit-engine/successors.js';
import { resurrect } from '../src/lib/fixit-engine/resurrect.js';
import { planFix } from '../src/lib/fixit.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'successor-rules');
const FILES = readdirSync(DIR);
const only = (apiId) => ({ ...REGISTRY, apis: REGISTRY.apis.filter((a) => a.id === apiId) });
const run = (code, apiId) => resurrect(code, { registry: only(apiId), catalog: { endpoints: [] }, redact: false });
const fully = (r) => r.matches.length > 0 && r.matches.every((m) => m.replaced) && r.unmapped.length === 0;

test('rules: 26 rules, one per API, each for a graveyard API in the registry', () => {
  assert.equal(RULES.length, 26);
  assert.equal(new Set(RULES.map((r) => r.api)).size, RULES.length);
  for (const r of RULES) {
    const api = REGISTRY.apis.find((a) => a.id === r.api);
    assert.ok(api, `${r.api} is in the registry`);
    assert.match(r.doc, /^https:\/\//, `${r.api} doc`);
    assert.ok(r.basis && r.name && r.to, `${r.api} basis/name/to`);
    assert.ok(r.kind === 'url' || r.kind === 'line', `${r.api} kind`);
    for (const f of r.fields || []) assert.ok(f.old && (f.new === null || typeof f.new === 'string'), `${r.api} field ${f.old}`);
    assert.equal(successorRule(r.api), r);
  }
});

for (const rule of RULES) {
  const langs = rule.kind === 'line' ? ['yaml'] : ['js', 'py'];
  for (const lang of langs) {
    test(`${rule.api} [${lang}]: before -> after`, () => {
      const name = `${rule.api}.${lang}.before.txt`;
      assert.ok(FILES.includes(name), `fixture ${name}`);
      const before = readFileSync(join(DIR, name), 'utf8');
      const after = readFileSync(join(DIR, `${rule.api}.${lang}.after.txt`), 'utf8');
      const r = run(before, rule.api);
      assert.ok(fully(r), `${rule.api} ${lang} fully rewritten: ${r.unmapped.map((u) => u.reason).join('; ')}`);
      assert.equal(r.code, after);
      // Fix-it takes the same file.
      const plan = planFix([{ path: `src/x.${lang}`, text: before }], rule.api, { registry: REGISTRY });
      assert.ok(plan, 'planFix accepts it');
      assert.equal(plan.changes[0].after.replace(/\n$/, ''), after.replace(/\n$/, ''));
      // A second run finds nothing left to change.
      assert.equal(run(after, rule.api).matches.filter((m) => !m.replaced).length, 0);
      if (rule.kind === 'url' && !rule.addressOnly) {
        const mark = lang === 'py' ? '# SCRIPTSOLD:' : '// SCRIPTSOLD:';
        assert.ok(after.includes(`${mark} ${rule.name} -> ${rule.to}`), 'header comment names the move');
        for (const f of (rule.fields || []).filter((x) => x.new === null && !(rule.urls || []).some((u) => u.fields))) {
          assert.ok(after.includes(f.old), `missing field ${f.old} is named`);
        }
      }
    });
  }
}

// Calls a rule cannot carry over in full: the file must stay exactly as it was (the existing rule).
const REFUSALS = [
  ['x-v11-search', 'js', 'unknown parameter', 'async function s(q) {\n  const r = await fetch(`https://api.twitter.com/1.1/search/tweets.json?q=${q}&result_type=popular`);\n  return r.json();\n}\n'],
  ['x-v11-search', 'py', 'parameters from a variable', 'import requests\n\n\ndef s(opts):\n    r = requests.get("https://api.twitter.com/1.1/search/tweets.json", params=opts)\n    return r.json()\n'],
  ['x-v11-search', 'py', 'spread parameters', 'import requests\n\n\ndef s(q, extra):\n    r = requests.get("https://api.twitter.com/1.1/search/tweets.json", params={"q": q, **extra})\n    return r.json()\n'],
  ['google-plus-api', 'js', 'fields selector', 'async function me(t) {\n  const r = await fetch(`https://www.googleapis.com/plus/v1/people/me?fields=displayName&access_token=${t}`);\n  return r.json();\n}\n'],
  ['google-plus-api', 'py', 'an endpoint with no rule', 'import requests\n\n\ndef act(uid):\n    return requests.get(f"https://www.googleapis.com/plus/v1/people/{uid}/activities/public").json()\n'],
  ['azure-ad-graph', 'js', '$links', 'async function m(t, tenant, id) {\n  const r = await fetch(`https://graph.windows.net/${tenant}/groups/${id}/$links/members?api-version=1.6`);\n  return r.json();\n}\n'],
  ['linkedin-open-apis', 'py', 'token in the address', 'import requests\n\n\ndef me(t):\n    return requests.get("https://api.linkedin.com/v1/people/~?format=json&oauth2_access_token=" + t).json()\n'],
  ['outlook-rest-api-v2', 'js', '$filter', 'async function f(t) {\n  const r = await fetch("https://outlook.office.com/api/v2.0/me/messages?$filter=IsRead eq false");\n  return r.json();\n}\n'],
  ['google-contacts-api', 'py', 'start-index paging', 'import requests\n\n\ndef c(h):\n    return requests.get("https://www.google.com/m8/feeds/contacts/default/full?alt=json&start-index=26", headers=h).json()\n'],
  ['google-sheets-api-v3', 'js', 'a structured query', 'async function r(k) {\n  const x = await fetch(`https://spreadsheets.google.com/feeds/list/${k}/od6/public/values?alt=json&sq=age>25`);\n  return x.json();\n}\n'],
  ['instagram-legacy-api', 'js', 'paging by max_id', 'async function r(t, id) {\n  const x = await fetch(`https://api.instagram.com/v1/users/self/media/recent/?access_token=${t}&max_id=${id}`);\n  return x.json();\n}\n'],
  ['bitbucket-api-v1', 'py', 'start paging', 'import requests\n\n\ndef c(o, r):\n    return requests.get(f"https://api.bitbucket.org/1.0/repositories/{o}/{r}/changesets?start=abc").json()\n'],
  ['crunchbase-v3', 'js', 'relationships', 'async function o(p, k) {\n  const r = await fetch(`https://api.crunchbase.com/v3.1/organizations/${p}?user_key=${k}&relationships=funding_rounds`);\n  return r.json();\n}\n'],
  ['gh-actions-macos-13', 'yaml', 'larger runner', 'jobs:\n  build:\n    runs-on: macos-13-large\n'],
  ['gh-actions-windows-2019', 'yaml', 'larger runner', 'jobs:\n  build:\n    runs-on: windows-2019-xlarge\n'],
];
// LinkedIn v1 and Crunchbase v3 also have a FoxAPIs mapping: when their successor rule refuses, the engine falls back to
// it (as before row 6033), so for those the check is that the successor rewrite was not made.
const FOXAPIS_FALLBACK = { 'linkedin-open-apis': 'api.linkedin.com/v2/userinfo', 'crunchbase-v3': 'api.crunchbase.com/api/v4' };
for (const [apiId, lang, why, before] of REFUSALS) {
  test(`${apiId} [${lang}]: left as written (${why})`, () => {
    const r = run(before, apiId);
    assert.ok(r.matches.length > 0, 'the dead call is found');
    if (FOXAPIS_FALLBACK[apiId]) {
      assert.ok(!r.code.includes(FOXAPIS_FALLBACK[apiId]), 'the successor rewrite is not made');
      assert.ok(!r.code.includes('SCRIPTSOLD:'), 'no successor comment');
      return;
    }
    assert.ok(!fully(r), 'not offered as a full rewrite');
    assert.equal(planFix([{ path: `src/x.${lang}`, text: before }], apiId, { registry: REGISTRY }), null);
  });
}

test('a file with one call the rule can rewrite and one it cannot is left whole', () => {
  const code = 'async function a(q) {\n  const r = await fetch(`https://api.twitter.com/1.1/search/tweets.json?q=${q}`);\n  return r.json();\n}\n\nasync function b(q) {\n  const r = await fetch(`https://api.twitter.com/1.1/search/tweets.json?q=${q}&result_type=mixed`);\n  return r.json();\n}\n';
  const r = run(code, 'x-v11-search');
  assert.equal(r.matches.length, 2);
  assert.equal(planFix([{ path: 'src/a.js', text: code }], 'x-v11-search', { registry: REGISTRY }), null);
});

test('an address with an interpolated call keeps the interpolation whole', () => {
  const r = run('async function s(q) {\n  const r = await fetch(`https://api.twitter.com/1.1/search/tweets.json?q=${encodeURIComponent(q)}&count=20`);\n  return r.json();\n}\n', 'x-v11-search');
  assert.ok(fully(r));
  assert.match(r.code, /recent\?query=\$\{encodeURIComponent\(q\)\}&max_results=20&tweet\.fields=/);
});

test('parameters added before a value joined on after the string', () => {
  const r = run('const u = "https://atlas.microsoft.com/map/tile/png?api-version=1.0&layer=basic&style=main&zoom=3&x=1&y=2&subscription-key=" + key;\n', 'azure-maps-render-v1');
  assert.ok(fully(r));
  assert.match(r.code, /&api-version=2024-04-01&subscription-key=" \+ key;/);
});

test('Outlook $select and $orderby names move to camelCase; other values untouched', () => {
  const rule = successorRule('outlook-rest-api-v2');
  const api = REGISTRY.apis.find((a) => a.id === 'outlook-rest-api-v2');
  const r = applySuccessor(rule, api, '  const r = await fetch("https://outlook.office.com/api/v2.0/me/messages?$select=Subject,ReceivedDateTime&$orderby=ReceivedDateTime desc&$top=5");', 'js');
  assert.ok(r.ok, r.reason);
  assert.match(r.text, /\$select=subject,receivedDateTime&\$orderby=receivedDateTime desc&\$top=5/);
});

test('result lists the fields with no equivalent and the parameter changes', () => {
  const before = readFileSync(join(DIR, 'linkedin-open-apis.js.before.txt'), 'utf8');
  const r = run(before, 'linkedin-open-apis');
  assert.deepEqual(r.unfilled.map((u) => u.field).sort(), ['headline', 'positions', 'publicProfileUrl']);
  assert.ok(r.changes.some((c) => /format=json are removed/.test(c)));
});

test('an address-only rule changes the address in place and adds no comment line', () => {
  const code = '<img src="https://logo.clearbit.com/stripe.com?size=64" alt="">\n';
  const r = resurrect(code, { registry: only('clearbit-logo'), catalog: { endpoints: [] }, redact: false, language: 'auto' });
  assert.ok(fully(r));
  assert.equal(r.code, '<img src="https://img.logo.dev/stripe.com?size=64&token=TODO_logo_dev_publishable_key&fallback=404" alt="">\n');
});

test('Graph API version rule keeps every parameter and only changes the version', () => {
  const r = run('async function p(t) {\n  const r = await fetch(`https://graph.facebook.com/v19.0/me/accounts?fields=name,access_token&limit=10&access_token=${t}`);\n  return r.json();\n}\n', 'facebook-graph-api-v20-and-older');
  assert.ok(fully(r));
  assert.match(r.code, /graph\.facebook\.com\/v26\.0\/me\/accounts\?fields=name,access_token&limit=10&access_token=\$\{t\}`/);
});
