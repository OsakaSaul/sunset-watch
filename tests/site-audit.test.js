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

test('site audit: a chat widget is pointed at GetFoxChat ONLY (row 6198), on its comparison page, with the plain reason and its changelog', () => {
  for (const t of TOOLS.filter((x) => x.cat === 'chat')) {
    const alts = alternativesFor(t);
    assert.equal(alts[0].name, 'GetFoxChat', t.id);
    assert.equal(alts[0].url, `https://getfoxchat.com/compare/${t.fox}`, t.id);
    assert.match(alts[0].why, /shows the visitor exactly what to click, including multi-step solutions/);
    assert.equal(alts.length, 1, `${t.id}: GetFoxChat only`);
    assert.match(alts[0].why, /announcements and a changelog/);
    assert.doesNotMatch(alts[0].why, /plan tier|tiers/, 'no claim the product does not make');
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

test('site audit: Bootstrap on the cdnjs twitter-bootstrap path is found (row 6226)', () => {
  const libs = detectLibraries([{ kind: 'url', url: 'https://cdnjs.cloudflare.com/ajax/libs/twitter-bootstrap/3.3.7/js/bootstrap.min.js' }]);
  assert.deepEqual(libs.map((l) => [l.id, l.version]), [['bootstrap', '3.3.7']]);
  const ng = detectLibraries([{ kind: 'url', url: 'https://cdnjs.cloudflare.com/ajax/libs/angular.js/1.7.9/angular.min.js' }]);
  assert.deepEqual(ng.map((l) => [l.id, l.version]), [['angularjs', '1.7.9']]);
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
  // row 6197: the company report (cover heading, then the three sections)
  assert.match(pdf, /\(Exit plan: acme\.example\) Tj/);
  assert.match(pdf, /\(1\. Top risks\) Tj/);
  assert.match(pdf, /\(2\. Critical items\) Tj/);
  assert.match(pdf, /\(3\. Tools to upgrade\) Tj/);
  assert.match(pdf, /\(Intercom/);
  assert.equal(switchPlan(AUDIT).length, 2);
  // a code pack is as before: no audit files, no cover
  const code = await buildExitPack({ kind: 'repo', name: 'x/y', target: 'x/y' }, { checked_at: AUDIT.checked_at, items: [] }, { generatedAt: AUDIT.checked_at });
  assert.ok(!code.files.some((f) => f.name === 'tool-stack.csv'));
  assert.doesNotMatch(Buffer.from(code.files.find((f) => f.name === 'exit-plan.pdf').data).toString('latin1'), /Summary: the top risks/);
});

// Row 6195: API version, mobile apps, job boards, extensions, Discord community, and the GetFoxChat changelog rule.
import { apiVersionOf, atsOf, atsEmbeds, inviteOf, communityAdvice, discordOf, GF_ADVICE } from '../src/lib/site-audit.js';

test('row 6195: an API still on v1 is noted, and is a sign only when its docs are over two years old', () => {
  const pages = [{ url: 'https://acme.com/', html: '<a href="https://api.acme.com/v1/users">API</a> curl https://api.acme.com/v1/orders' }];
  const old = apiVersionOf('acme.com', pages, '2023-05-01', 'https://docs.acme.com', NOW);
  assert.equal(old.sign, true);
  assert.match(old.text, /still on v1 \(https:\/\/api\.acme\.com\/v1\).*last dated 2023-05-01/);
  assert.equal(apiVersionOf('acme.com', pages, '2026-11-01', null, NOW).sign, false);
  assert.equal(apiVersionOf('acme.com', [{ url: 'x', html: 'https://api.acme.com/v1/a https://api.acme.com/v2/b' }], null, null, NOW), null, 'a newer version exists');
  assert.equal(apiVersionOf('acme.com', [{ url: 'x', html: 'https://api.other.com/v1/a' }], null, null, NOW), null, 'another company\'s API');
});

test('row 6195: job boards are found from links and embeds', () => {
  assert.deepEqual(atsOf([{ url: 'https://boards.greenhouse.io/acme' }]), { ats: 'Greenhouse', co: 'acme' });
  assert.deepEqual(atsOf([{ url: 'https://jobs.lever.co/acme/abc' }]), { ats: 'Lever', co: 'acme' });
  assert.deepEqual(atsOf([{ url: 'https://jobs.ashbyhq.com/acme' }]), { ats: 'Ashby', co: 'acme' });
  assert.deepEqual(atsOf([{ url: 'https://apply.workable.com/acme/' }]), { ats: 'Workable', co: 'acme' });
  assert.equal(atsOf([{ url: 'https://acme.com/careers' }]), null);
  assert.deepEqual(atsOf(atsEmbeds('<script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script> <iframe src="https://job-boards.greenhouse.io/acme"></iframe>')), { ats: 'Greenhouse', co: 'acme' });
});

test('row 6195: Discord invites are read from discord.gg and discord.com/invite links', () => {
  assert.equal(inviteOf([{ url: 'https://acme.com/blog' }, { url: 'https://discord.gg/acme-dev' }]), 'acme-dev');
  assert.equal(inviteOf([{ url: 'https://discord.com/invite/AbC123' }]), 'AbC123');
  assert.equal(inviteOf([{ url: 'https://discord.com/channels/1/2' }]), null);
});

const GID = '839993398554656828';
function gfCtx({ listedName = 'Acme', guild = GID, claimed = false, icon = true } = {}) {
  return {
    fetch: async (url) => {
      const u = String(url);
      const j = (x) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.startsWith('https://discord.com/api/v10/invites/acme')) return j({ guild: { id: GID, name: 'Acme' }, approximate_member_count: 5000, approximate_presence_count: 400 });
      if (u.startsWith('https://discord.com/api/v10/invites/other')) return j({ guild: { id: '111111111111111111', name: 'Acme' } });
      if (u.includes('gf-directory-data?q=')) return j({ rows: [{ url: '/discord/acme', name: listedName }] });
      if (u.includes('gf-directory-data?path=')) return j({ server: { id: 'dd076f8f-b658-4db4-acd0-e186e1193211', claimed, logo_url: icon ? `https://cdn.discordapp.com/icons/${guild}/x.png` : null, join_link: icon ? null : `https://discord.gg/${guild === GID ? 'acme' : 'other'}` } });
      return new Response('', { status: 404 });
    },
  };
}

test('row 6195: a listed, unclaimed server gets the claim link and the analytics advice first', async () => {
  const c = await discordOf(gfCtx(), [{ url: 'https://discord.gg/acme' }]);
  assert.equal(c.listed, true);
  assert.equal(c.claimed, false);
  assert.equal(c.members, 5000);
  assert.equal(c.claim_url, 'https://www.groupfinds.com/claim/dd076f8f-b658-4db4-acd0-e186e1193211?intent=claim');
  const adv = communityAdvice(c);
  assert.equal(adv.url, c.claim_url);
  assert.match(adv.advice, /^Add the GroupFinds bot for the analytics Discord does not give you: growth, activity and retention/);
  assert.match(GF_ADVICE, /moderation and levelling/);
  assert.match(GF_ADVICE, /free and adds a server page, a permanent invite, and member and online history/);
});

test('row 6195: a claimed server gets no advice; a same-name server that is another guild is not a match', async () => {
  const claimed = await discordOf(gfCtx({ claimed: true }), [{ url: 'https://discord.gg/acme' }]);
  assert.equal(claimed.claimed, true);
  assert.equal(communityAdvice(claimed).advice, '');
  const other = await discordOf(gfCtx({ guild: '222222222222222222' }), [{ url: 'https://discord.gg/acme' }]);
  assert.equal(other.listed, false, 'icon names another guild');
  const viaJoin = await discordOf(gfCtx({ icon: false }), [{ url: 'https://discord.gg/acme' }]);
  assert.equal(viaJoin.listed, true, 'join link opens the same guild');
  const nameOnly = await discordOf(gfCtx({ listedName: 'Acme Fans' }), [{ url: 'https://discord.gg/acme' }]);
  assert.equal(nameOnly.listed, false);
  assert.equal(communityAdvice(nameOnly).url, 'https://www.groupfinds.com/add-community');
  assert.equal(await discordOf(gfCtx(), [{ url: 'https://acme.com/' }]), null, 'no invite, no section');
});

test('row 6195 (Saul 17:06 JST): with GetFoxChat recommended for chat, the changelog goes to GetFoxChat, never FoxPlug beside it', () => {
  const head = { id: 'headway', name: 'Headway', cat: 'changelog' };
  const withChat = alternativesFor(head, { chat: true });
  assert.equal(withChat[0].name, 'GetFoxChat');
  assert.ok(!withChat.some((a) => a.name === 'FoxPlug'));
  assert.equal(alternativesFor(head)[0].name, 'FoxPlug', 'no chat widget: FoxPlug stays');
  const beamer = alternativesFor({ id: 'beamer', name: 'Beamer', cat: 'changelog' }, { chat: true });
  assert.ok(!beamer.some((a) => a.name === 'Beamer'), 'never itself');
  // row 6198: GetFoxChat alone, no FoxPlug, Beamer or Headway beside it
  assert.deepEqual(withChat.map((a) => a.name), ['GetFoxChat']);
  assert.deepEqual(beamer.map((a) => a.name), ['GetFoxChat']);
});

test('row 6198: Crisp is found by its loader, its global or its website id, the way a tag manager container carries it', () => {
  const crisp = (h) => detectTools(h).some((t) => t.id === 'crisp');
  assert.ok(crisp('<script src="https://client.crisp.chat/l.js" async></script>'));
  assert.ok(crisp('window.$crisp=[];window.CRISP_WEBSITE_ID="x";'));
  assert.ok(crisp('"vtp_html":"\\x3cscript\\x3ewindow.$crisp=[];"'));
  assert.ok(!crisp('<p>crisp bacon</p>'));
});

test('row 6195: the pack carries the community section and the new neglect kinds', async () => {
  const audit = { domain: 'acme.com', checked_at: '2026-12-21T00:00:00Z', read: true, libraries: [], tools: [], unread: [],
    neglect: [{ kind: 'apps', icon: 'clock', text: 'Its iPhone app Acme was last updated 2023-01-02, 4 years ago.', date: '2023-01-02', url: 'https://apps.apple.com/app/id1', sign: true },
      { kind: 'jobs', icon: 'people', text: 'Job posts are disappearing: 2 open roles now, 12 on 2025-12-20.', date: '2025-12-20', url: 'https://jobs.lever.co/acme', url2: 'https://web.archive.org/web/20251220000000/https://jobs.lever.co/acme', sign: true }],
    community: { invite: 'https://discord.gg/acme', read: true, name: 'Acme', guild_id: GID, members: 5000, online: 400, listed: true, claimed: false, page: 'https://www.groupfinds.com/discord/acme', claim_url: 'https://www.groupfinds.com/claim/x?intent=claim' } };
  const pack = await buildExitPack({ kind: 'vendor', name: 'Acme', target: 'acme.com' }, { checked_at: '2026-12-21T00:00:00Z', items: [] }, { generatedAt: '2026-12-21T00:00:00Z', audit, risks: [] });
  const names = pack.files.map((f) => f.name);
  const reg = JSON.parse(pack.files[names.indexOf('register.json')].data);
  assert.equal(reg.community.claim_url, 'https://www.groupfinds.com/claim/x?intent=claim');
  assert.match(reg.community.advice, /^Add the GroupFinds bot/);
  const csv = pack.files[names.indexOf('neglect-signs.csv')].data;
  assert.match(csv, /Mobile app/);
  assert.match(csv, /Job posts/);
});

test('row 6195: only a 404 from Discord makes a dead invite; no answer is said as no answer', async () => {
  const mk = (status) => ({ fetch: async () => new Response(status === 404 ? '{"code":10006}' : '', { status }) });
  const dead = await discordOf(mk(404), [{ url: 'https://discord.gg/gone' }]);
  assert.equal(dead.dead, true);
  assert.match(dead.why, /no longer valid/);
  const busy = await discordOf(mk(429), [{ url: 'https://discord.gg/busy' }]);
  assert.equal(busy.read, false);
  assert.ok(!busy.dead);
  assert.equal(busy.why, 'Discord did not answer this time.');
});
