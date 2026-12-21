// Row 6194: the Doomsday site audit (neglect signs, tool stack, switch advice) and the company pack sections.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectTools, mailTools, alternativesFor, copyrightYear, datesInHtml, linksOf, topRisks, TOOLS, ALTERNATIVES } from '../src/lib/site-audit.js';
import { buildExitPack, switchPlan, neglectCsv } from '../src/lib/exit-pack.js';
import { detectLibraries } from '../src/api/site-scan.js';

const NOW = Date.parse('2026-12-21T00:00:00Z');

test('site audit: tools are read from the page and its scripts', () => {
  const html = '<script src="https://widget.intercom.io/widget/abc"></script><script async src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"></script><script>ga("create","UA-12345-1")</script><script src="https://js.stripe.com/v3/"></script>';
  const ids = detectTools(html).map((t) => t.id);
  for (const id of ['intercom', 'gtm', 'ua', 'stripe']) assert.ok(ids.includes(id), id);
  const ua = detectTools(html).find((t) => t.id === 'ua');
  assert.match(ua.flag.text, /stopped processing data on 2023-07-01/);
  assert.match(ua.flag.url, /^https:\/\/support\.google\.com\//);
  assert.deepEqual(detectTools('<p>nothing here</p>'), []);
});

test('site audit: mail servers and senders come from MX and SPF, an unknown server is named by where it is', () => {
  const m = mailTools(['aspmx.l.google.com'], ['"v=spf1 include:_spf.google.com include:sendgrid.net ~all"']);
  assert.deepEqual(m.map((t) => [t.cat, t.name]), [['email', 'Google Workspace'], ['sending', 'SendGrid']]);
  assert.equal(mailTools(['mx1.example-host.net'], [])[0].name, 'Mail server at example-host.net');
  assert.deepEqual(mailTools([], []), []);
});

test('site audit: a chat widget is pointed at GetFoxChat first, on its comparison page, with the plain reason', () => {
  for (const t of TOOLS.filter((x) => x.cat === 'chat')) {
    const alts = alternativesFor(t);
    assert.equal(alts[0].name, 'GetFoxChat', t.id);
    assert.equal(alts[0].url, `https://getfoxchat.com/compare/${t.fox}`, t.id);
    assert.match(alts[0].why, /shows the visitor exactly what to click, including multi-step solutions/);
    assert.ok(alts.length >= 2 && alts.length <= 3);
    assert.ok(!alts.slice(1).some((a) => a.name.toLowerCase().startsWith(t.name.toLowerCase().split(' ')[0])), `${t.id}: never itself`);
  }
  // our other products only where they fit
  assert.equal(alternativesFor({ id: 'headway', name: 'Headway', cat: 'changelog' })[0].name, 'FoxPlug');
  assert.equal(alternativesFor({ id: 'clearbit', name: 'Clearbit', cat: 'enrichment' })[0].name, 'FoxAPIs');
  assert.ok(!alternativesFor({ id: 'sentry', name: 'Sentry', cat: 'errors' }).some((a) => /Fox/.test(a.name)));
  // every alternative links a page of its own, no prices in the words
  for (const list of Object.values(ALTERNATIVES)) for (const a of list) { assert.match(a.url, /^https:\/\//); assert.doesNotMatch(`${a.name} ${a.why}`, /\$\d/); }
});

test('site audit: dates and the footer year are read, never guessed', () => {
  assert.equal(copyrightYear('<body><main>x</main><footer>© 2017 RiteKit</footer></body>'), 2017);
  assert.equal(copyrightYear('<body><footer>Copyright &copy; 2015 - 2024 Acme</footer></body>'), 2024);
  assert.equal(copyrightYear('<body><footer>Acme</footer></body>'), null);
  assert.deepEqual(datesInHtml('<time datetime="2022-01-20T10:00:00Z">Jan 20, 2022</time> 3 March 2021 and 2099-01-01', NOW), ['2021-03-03', '2022-01-20']);
  assert.deepEqual(linksOf('<a href="/blog">Blog</a><a href="mailto:x@y">m</a>', 'https://a.example/').map((l) => l.url), ['https://a.example/blog']);
});

test('site audit: Vuetify is found from its stylesheet comment', () => {
  const libs = detectLibraries([{ kind: 'text', url: 'https://a.example/app.css', text: '/*! Vuetify v2.6.10 by vuetifyjs.com */' }]);
  assert.deepEqual(libs.map((l) => [l.id, l.version]), [['vuetify', '2.6.10']]);
});

const AUDIT = {
  domain: 'acme.example', checked_at: '2026-12-21T00:00:00.000Z', read: true, unread: ['its public code host (no answer this time)'],
  libraries: [{ kind: 'library', text: 'jQuery 1.11.2 is past its end of life: no more fixes, security ones included.', url: 'https://endoflife.date/jquery', sign: true, status: 'ended' }],
  neglect: [
    { kind: 'library', text: 'jQuery 1.11.2 is past its end of life: no more fixes, security ones included.', date: '', url: 'https://endoflife.date/jquery', sign: true, status: 'ended' },
    { kind: 'updates', text: 'Its sitemap says the newest page change was 2017-07-24, 9 years ago.', date: '2017-07-24', url: 'https://acme.example/sitemap.xml', sign: true },
    { kind: 'cert', text: 'Its security certificate is valid until 2027-01-25.', date: '2027-01-25', url: 'https://crt.sh/?q=acme.example', sign: false },
  ],
  tools: [
    { id: 'intercom', name: 'Intercom', cat: 'chat', category: 'Chat or support widget', effort: 'S', evidence: 'widget.intercom.io', flags: [], alternatives: alternativesFor(TOOLS.find((t) => t.id === 'intercom')) },
    { id: 'ua', name: 'Universal Analytics (old Google Analytics)', cat: 'analytics', category: 'Analytics', effort: 'S', evidence: 'UA-1', flags: [{ text: 'Universal Analytics stopped processing data on 2023-07-01.', url: 'https://support.google.com/analytics/answer/11583528' }], alternatives: [] },
  ],
};

test('site audit: the top risks put ended APIs and dead code first, each with its source', () => {
  const r = topRisks({ doom: { findings: [{ sign: true, text: 'Layoff notice filed', url: 'https://x.example/n' }] }, graveyard: [{ name: 'Acme API v1', status: 'ended', date: '2025-01-01', url: 'https://acme.example/notice' }], audit: AUDIT });
  assert.equal(r[0].text, 'Acme API v1 ended 2025-01-01.');
  assert.match(r[1].text, /jQuery 1\.11\.2/);
  assert.ok(r.length <= 5 && r.every((x) => x.text));
});

test('exit pack (company): neglect signs and the tool stack with a switch plan, as CSV, JSON and a PDF report with a cover', async () => {
  const items = [{ key: 'vendor:acme.example', kind: 'vendor', name: 'Acme', domain: 'acme.example', status: 'ok', note: 'Healthy', url: 'https://scriptsold.com/doomsday/acme.example' }];
  const risks = topRisks({ doom: { findings: [] }, graveyard: [], audit: AUDIT });
  const pack = await buildExitPack({ kind: 'vendor', name: 'acme.example', target: 'acme.example' }, { checked_at: AUDIT.checked_at, items }, { generatedAt: AUDIT.checked_at, audit: AUDIT, risks });
  const names = pack.files.map((f) => f.name);
  for (const n of ['register.csv', 'register.json', 'neglect-signs.csv', 'tool-stack.csv', 'exit-plan.pdf', 'README.txt', 'manifest.json']) assert.ok(names.includes(n), n);
  const json = JSON.parse(pack.files.find((f) => f.name === 'register.json').data);
  assert.equal(json.neglect_signs.length, 3);
  assert.equal(json.tool_stack[0].replace_with[0].name, 'GetFoxChat');
  assert.equal(json.tool_stack[0].replace_with[0].recommended, true);
  assert.equal(json.tool_stack[1].action, 'Replace: it carries a flag.');
  assert.ok(json.top_risks.length >= 2);
  const tools = pack.files.find((f) => f.name === 'tool-stack.csv').data;
  assert.match(tools, /^ref,kind,tool,seen_as,flags,action,replace_with,replace_with_links,effort/);
  assert.match(tools, /TOOL-001,Chat or support widget,Intercom/);
  assert.match(neglectCsv(AUDIT, { generated_at: 'x' }), /NEG-002,No sign of updates,"Its sitemap says/);
  const pdf = Buffer.from(pack.files.find((f) => f.name === 'exit-plan.pdf').data).toString('latin1');
  assert.match(pdf, /\(Exit-plan pack\) Tj/);
  assert.match(pdf, /Summary: the top risks/);
  assert.match(pdf, /Neglect signs \\\(2 of 3 findings\\\)/);
  assert.match(pdf, /Tool stack and switch plan \\\(2 tools\\\)/);
  assert.equal(switchPlan(AUDIT).length, 2);
  // a code pack is as before: no audit files, no cover
  const code = await buildExitPack({ kind: 'repo', name: 'x/y', target: 'x/y' }, { checked_at: AUDIT.checked_at, items: [] }, { generatedAt: AUDIT.checked_at });
  assert.ok(!code.files.some((f) => f.name === 'tool-stack.csv'));
  assert.doesNotMatch(Buffer.from(code.files.find((f) => f.name === 'exit-plan.pdf').data).toString('latin1'), /Summary: the top risks/);
});
