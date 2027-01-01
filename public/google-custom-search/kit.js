// Row 7292: the words that go with a patch: the settings to make, how to put it in, the test list and the note for the
// customer or the boss. Pure (tested).
export const WAY_NAMES = { agent: 'Agent Search', brave: 'Brave Search', searxng: 'SearXNG', serpapi: 'SerpApi' };
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** [[name, what it holds]] for one way. */
export function settings(way) {
  if (way === 'agent') return [['SEARCH_API_KEY', 'a key of your Google Cloud project, limited to the Discovery Engine API'], ['SEARCH_PROJECT_ID', 'the id of that project'], ['SEARCH_APP_ID', 'the id of the search app you made there, with your sites in it']];
  if (way === 'searxng') return [['SEARCH_BASE_URL', 'the address of your own SearXNG server, with json added to its search formats'], ['SEARCH_SITES', 'only if the old engine searched certain sites: example.com,docs.example.com']];
  return [['SEARCH_API_KEY', `your ${WAY_NAMES[way]} key`], ['SEARCH_SITES', 'only if the old engine searched certain sites: example.com,docs.example.com']];
}

/** For a line no patch can change: the new request, and where each old field comes from. The same as in the stand-in files. */
export function byHand(way) {
  if (way === 'agent') {
    return { request: 'POST https://discoveryengine.googleapis.com/v1/projects/SEARCH_PROJECT_ID/locations/global/collections/default_collection/engines/SEARCH_APP_ID/servingConfigs/default_search:searchLite?key=SEARCH_API_KEY\ncontent-type: application/json\n\n{"query": "your words", "pageSize": 10, "offset": 0, "contentSearchSpec": {"snippetSpec": {"returnSnippet": true}}}',
      params: [['q', 'query'], ['num', 'pageSize'], ['start', 'offset, counted from 0: start minus 1']],
      answer: [['items', 'results'], ['title', 'document.derivedStructData.title'], ['link', 'document.derivedStructData.link'], ['snippet', 'document.derivedStructData.snippets, the first one, its snippet'], ['searchInformation.totalResults', 'totalSize']] };
  }
  if (way === 'brave') {
    return { request: 'GET https://api.search.brave.com/res/v1/web/search?q=your+words&count=10&offset=0&result_filter=web&text_decorations=false\naccept: application/json\nx-subscription-token: SEARCH_API_KEY',
      params: [['q', 'q'], ['num', 'count'], ['start', 'offset, in pages from 0 to 9: start 11 is offset 1']],
      answer: [['items', 'web.results'], ['title', 'title'], ['link', 'url'], ['snippet', 'description'], ['searchInformation.totalResults', 'not given']] };
  }
  if (way === 'serpapi') {
    return { request: 'GET https://serpapi.com/search.json?engine=google&q=your+words&start=0&api_key=SEARCH_API_KEY',
      params: [['q', 'q'], ['num', 'not sent: take the first ones of the answer'], ['start', 'start, counted from 0: start minus 1']],
      answer: [['items', 'organic_results'], ['title', 'title'], ['link', 'link'], ['snippet', 'snippet'], ['searchInformation.totalResults', 'search_information.total_results']] };
  }
  return { request: 'GET SEARCH_BASE_URL/search?q=your+words&format=json&pageno=1',
    params: [['q', 'q'], ['num', 'not sent: take the first ones of the answer'], ['start', 'pageno: start 11 is page 2']],
    answer: [['items', 'results'], ['title', 'title'], ['link', 'url'], ['snippet', 'content'], ['searchInformation.totalResults', 'not given']] };
}

/** How the patch goes in, as steps. */
export function steps(way) {
  return ['Save the patch as fix.patch in the top folder of the project.', 'Run: git apply fix.patch', `Make the settings: ${settings(way).map(([n]) => n).join(', ')}.`, 'Run one search. Then take out the old key and the old engine id.'];
}

/** The test list. result: makePatch's answer. */
export function tests(result, way) {
  const list = [
    ['A search with results', 'Search for a word you know. The page shows titles, links and texts as before.'],
    ['A search without results', 'Search for a made-up word such as qzxv81. The program says that nothing was found and does not stop.'],
    ['The second page', 'Ask for the next results (start=11). They differ from the first ten.'],
    ['A missing key', 'Take SEARCH_API_KEY out for a moment. The program shows its own error message, not an empty page.'],
  ];
  if (way === 'searxng') list[3] = ['The server is down', 'Point SEARCH_BASE_URL at a wrong address for a moment. The program shows its own error message, not an empty page.'];
  if (way === 'brave' || way === 'searxng') list.push(['The number of matches', 'This service does not count all matches. If the page shows "about 1,200 results", take that line out.']);
  if (way === 'agent') list.push(['Your sites are in', 'Search for a title from each site you added. A site that shows nothing is not read yet.']);
  else list.push(['Only your sites', 'If the old engine searched certain sites, check that no other site appears. SEARCH_SITES sets them.']);
  const files = result.changed.map((c) => c.path);
  if (files.length > 1) list.push(['Every changed file', `Run each part that searches once: ${files.join(', ')}.`]);
  for (const n of result.notes) list.push([`${n.path}, line ${n.line}`, n.note]);
  return list;
}

/** The note for the customer or the boss, plain text. what: the repository or project, or ''. */
export function note(result, way, { what = '', now = Date.now() } = {}) {
  const past = now >= Date.UTC(2027, 0, 1, 8);
  const patched = result.places.filter((p) => p.state !== 'hand').length;
  const hand = result.places.length - patched;
  const files = new Set(result.places.map((p) => p.path)).size;
  return [
    `Google Custom Search ${past ? 'reached its end date' : 'will be switched off'} on January 1, 2027`,
    '',
    `Google ${past ? 'set January 1, 2027 as the end of' : 'is ending'} the search service (Custom Search JSON API) that ${what || 'our program'} uses. ${past ? 'Without a change the search stops giving results, if it has not stopped already.' : 'After that day the search gives no results unless we change it.'} Google's notice: https://developers.google.com/custom-search/v1/overview`,
    '',
    `We found ${many(result.places.length, 'place')} in ${many(files, 'file')} that use it. ${patched ? `A change is written for ${patched} of them.` : ''}${hand ? ` ${many(hand, 'place needs', 'places need')} a person.` : ''}`.trim(),
    '',
    `The search moves to ${WAY_NAMES[way]}. ${way === 'searxng' ? 'It has no fee, but it runs on a server of ours.' : 'It needs an account of ours and is paid by use.'} Results will not be exactly the same as before.`,
    '',
    'What people will notice: the same search, in the same place. We test it before it goes live, and the old version can be put back at any time, but the old search itself does not come back.',
  ].join('\n');
}

/** The search box way: Google's own box, for an engine with 50 domains or fewer. cx: the engine id if the code shows it. */
export const boxCode = (cx) => `<script async src="https://cse.google.com/cse.js?cx=${/^[\w:.-]{5,80}$/.test(cx || '') ? cx : 'YOUR_ENGINE_ID'}"></script>\n<div class="gcse-search"></div>`;
export function engineId(files) {
  for (const f of files) {
    const m = /\bcx\b['"]?\s*(?:=>|=|:|,)\s*['"]?((?:[0-9]{10,}:[\w-]{5,})|(?:[0-9a-f]{17}))\b/i.exec(f.text);
    if (m) return m[1];
  }
  return '';
}
