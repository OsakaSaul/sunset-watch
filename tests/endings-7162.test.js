// Row 7162: the endings our next emails are about must be named, with date and line, in the scan of the people we write to;
// code that looks like them must stay clean.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detect } from '../public/scan/engine/detect.js';
import { browserRegistry } from '../src/lib/browser-registry.js';
import { withRetirements } from '../src/lib/retirements.js';

const registry = JSON.parse(readFileSync(new URL('../data/registry.json', import.meta.url), 'utf8'));
const inBrowser = browserRegistry(registry);
const at = (id, code, reg = inBrowser) => [...new Set(detect(code, reg).filter((m) => m.apiId === id).map((m) => m.line + 1))];

const CASES = {
  'hubspot-oauth-v1': { date: '2027-02-16', found: {
    'Node, fetch': ["const r = await fetch('https://api.hubapi.com/oauth/v1/token', { method: 'POST', body });", [1]],
    'Node, read a token': ['const HUB = 1;\nawait fetch(`https://api.hubapi.com/oauth/v1/access-tokens/${token}`);', [2]],
    'Node, library': ["import { Client } from '@hubspot/api-client';\nconst t = await client.oauth.tokensApi.create('refresh_token');", [2]],
    'Node, address in a variable': ['// HubSpot\nconst r = await axios.post(`${base}/oauth/v1/token`, form);', [2]],
    Python: ['TOKEN_URL = "https://api.hubapi.com/oauth/v1/token"', [1]],
    'Python, library': ['from hubspot import HubSpot\ntokens = api_client.oauth.tokens_api.create(grant_type="authorization_code")', [2]],
    PHP: ["curl_setopt($ch, CURLOPT_URL, 'https://api.hubapi.com/oauth/v1/refresh-tokens/' . $t);", [1]],
    Ruby: ["HUBSPOT = 'https://api.hubapi.com'\nclient.request(:post, '/oauth/v1/token', {})", [2]],
    Go: ['TokenURL: "https://api.hubapi.com/oauth/v1/token",', [1]],
    Java: ['private static final String TOKEN_URL = "https://api.hubapi.com/oauth/v1/token";', [1]],
    'C#': ['public const string Token = "https://api.hubapi.com/oauth/v1/token";', [1]],
  }, clean: [
    "fetch('https://api.hubapi.com/oauth/2026-03/token', { method: 'POST' })", "fetch('https://api.hubapi.com/oauth/2026-03/token/introspect')",
    "location.href = 'https://app.hubspot.com/oauth/authorize?client_id=1';", "fetch('https://api.hubapi.com/crm/v3/objects/contacts')",
    "const tokenUrl = 'https://api.example.com/oauth/v1/token';", 'await client.oauth.tokensApi.create();', "tokenURL: 'https://airtable.com/oauth2/v1/token', // like HubSpot",
  ] },
  'zendesk-incremental-third-party': { date: '2027-01-19', found: {
    'Python, whole address': ['requests.get("https://acme.zendesk.com/api/v2/incremental/tickets/cursor.json?start_time=0")', [1]],
    'Python, company in a variable': ['url = f"https://{sub}.zendesk.com/api/v2/incremental/ticket_events.json?start_time={t}"', [1]],
    'Python, host in a variable': ['url = f"{self.base}/api/v2/incremental/users/cursor.json"', [1]],
    'Python, zenpy': ['from zenpy import Zenpy\nfor t in zenpy_client.tickets.incremental(start_time=0):', [2]],
    Node: ['const page = await get(`${host}/api/v2/incremental/organizations.json`);', [1]],
    Go: ['zen := c.Zendesk.URL + "/api/v2/incremental/tickets.json?start_time=" + s', [1]],
    'Go, short path': ['// Zendesk\nerr := client.get("incremental/tickets.json")', [2]],
    Ruby: ['ZendeskAPI::Ticket.incremental_export(client, start_time)', [1]],
    PHP: ["$r = $http->get($this->host . '/api/v2/incremental/ticket_metric_events.json');", [1]],
    'voice, help center, chat': ["get('/api/v2/channels/voice/stats/incremental/calls');\nget('/api/v2/help_center/incremental/articles');\nget('/api/v2/chat/incremental/chats');", [1, 2, 3]],
  }, clean: [
    "get('https://acme.zendesk.com/api/v2/tickets.json')", "get('https://acme.zendesk.com/api/v2/ticket_audits.json')", "get('https://acme.zendesk.com/api/v2/search/export.json')",
    'updated_at = dlt.sources.incremental("updated_at")', "get('/api/v2/incremental/backup')", "rows = load('incremental/users')", 'await store.tickets.incremental(5)',
  ] },
  'salesforce-username-password-flow': { date: '2027-02-20', found: {
    Python: ['url = f"{base}/services/oauth2/token"\ndata = {\n    "grant_type": "password",\n    "username": u,\n}', [3]],
    'Python, in the address': ['requests.post(f"https://login.salesforce.com/services/oauth2/token?grant_type=password&username={u}")', [1]],
    Node: ["const params = new URLSearchParams();\nparams.append('grant_type', 'password');\nawait axios.post(host + '/services/oauth2/token', params);", [2]],
    'Node, object': ["post(`${login}/services/oauth2/token`, {\n  grant_type: 'password',\n});", [2]],
    PHP: ["$url = $login . '/services/oauth2/token';\n$body = ['grant_type' => 'password'];", [2]],
    'PHP, form parts': ["$url = '/services/oauth2/token';\n$p = array( 'name' => 'grant_type', 'contents' => 'password' );", [2]],
    Ruby: ["uri = '/services/oauth2/token'\nform = { grant_type: 'password' }", [2]],
    Go: ['v.Set("grant_type", "password")\nhttp.PostForm(host+"/services/oauth2/token", v)', [1]],
    Java: ['params.add(new BasicNameValuePair("grant_type", "password"));\nnew HttpPost(LOGIN + "/services/oauth2/token");', [1]],
    'C#': ['new KeyValuePair<string,string>("grant_type", "password"),\nawait c.PostAsync($"{login}/services/oauth2/token", f);', [1]],
    curl: ['curl https://login.salesforce.com/services/oauth2/token \\\n  -d "grant_type=password" \\\n  -d "client_id=$ID"', [2]],
  }, clean: [
    'post("https://login.salesforce.com/services/oauth2/token", {"grant_type": "client_credentials"})', 'post(b + "/services/oauth2/token", {"grant_type": "refresh_token", "password": p})',
    'post(b + "/services/oauth2/token", {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer"})', 'post("https://auth.example.com/oauth/token", {"grant_type": "password"})',
    'sf = Salesforce(username=u, password=p, security_token=t)', 'url = "/services/oauth2/token"\nkind = {"grant_type": "passwordless"}',
  ] },
  'circleci-api-v1-triggers': { date: '2027-02-01', found: {
    'curl, POST': ['curl -X POST "https://circleci.com/api/v1.1/project/github/acme/app/tree/main?circle-token=$T"', [1]],
    'curl, over lines': ['curl -u ${T}: \\\n     -d build_parameters[CIRCLE_JOB]=nightly \\\n     https://circleci.com/api/v1.1/project/github/acme/app/tree/main', [3]],
    'curl, v1 and /build': ['curl --request POST https://circleci.com/api/v1/project/acme/app\ncurl --request POST https://circleci.com/api/v1.1/project/gh/acme/app/build', [1, 2]],
    Node: ["const url = 'https://circleci.com/api/v1.1/project/github/acme/app/tree/main?circle-token=' + t;\nrequest({ url, method: 'POST' });", [1]],
    Python: ['requests.post(\n    "https://circleci.com/api/v1.1/project/github/acme/app/tree/main",\n    json={})', [2]],
    'run again': ['url = `https://circleci.com/api/v1.1/project/github/acme/app/${n}/retry`;\nurl2 = `https://circleci.com/api/v1.1/project/github/acme/app/${n}/ssh`;', [1, 2]],
  }, clean: [
    'curl https://circleci.com/api/v1.1/project/github/acme/app/tree/main', 'requests.get("https://circleci.com/api/v1.1/project/github/acme/app/tree/main?limit=1")',
    'curl "https://circleci.com/api/v1.1/project/github/acme/app/$N/artifacts"', 'curl -X POST "https://circleci.com/api/v1.1/project/github/acme/app/$N/cancel"',
    'curl -X POST https://circleci.com/api/v2/project/gh/acme/app/pipeline', 'curl -X POST https://circleci.com/api/v3/runs', "fetch('https://circleci.com/api/v1.1/me')",
  ] },
  'buffer-rest-api-v1': { date: '2027-02-01', found: { Node: ["fetch('https://api.bufferapp.com/1/profiles.json?access_token=' + t)", [1]], PHP: ["$u = 'https://api.bufferapp.com/1/updates/create.json';", [1]] }, clean: ["fetch('https://buffer.com/pricing')", 'const b = new Buffer(10);'] },
  'contentful-periodic-usages': { date: '2027-02-28', found: { Node: ['fetch(`https://api.contentful.com/organizations/${org}/organization_periodic_usages`)', [1]], Python: ['r = get(base + "/space_periodic_usages")', [1]] }, clean: ["fetch('https://api.contentful.com/spaces/1/entries')", 'fetch(`https://api.contentful.com/organizations/${org}/usages-detailed`)'] },
  'tomtom-notifications-api': { date: '2027-01-31', found: { Node: ["fetch('https://api.tomtom.com/notifications/1/groups?key=' + k)", [1]] }, clean: ["fetch('https://api.tomtom.com/search/2/geocode/a.json?key=' + k)", "fetch('https://api.tomtom.com/geofencing/1/projects')"] },
  leancloud: { date: '2027-01-12', found: { Node: ["const AV = require('leancloud-storage');", [1]], 'Node, engine': ["import AV from 'leanengine';", [1]], Python: ['import leancloud', [1]], Java: ['import cn.leancloud.LCObject;', [1]], REST: ['curl https://abc.api.lncldglobal.com/1.1/classes/Post', [1]] }, clean: ["require('lean-storage')", 'import lean', '// see https://docs.leancloud.cn/en/'] },
  'hubspot-hcms-serverless': { date: '2027-02-01', found: { Page: ["fetch('/_hcms/api/form-handler', { method: 'POST' })", [1]], 'Whole address': ['axios.post("https://www.acme.com/_hcms/api/save")', [1]] }, clean: ["fetch('/hs/serverless/form-handler')", '<img src="/_hcms/image/a.png">'] },
};

for (const [id, c] of Object.entries(CASES)) {
  test(`${id}: listed with its date, from the maker's own page`, () => {
    const e = registry.apis.find((a) => a.id === id);
    assert.deepEqual([e.status, e.date, e.source.official], ['scheduled', c.date, true]);
    assert.ok(e.quote && e.steps.length && e.breaks.length);
  });
  for (const [lang, [code, lines]] of Object.entries(c.found)) test(`${id} is found: ${lang}`, () => assert.deepEqual(at(id, code), lines));
  test(`${id}: look-alikes are left alone`, () => { for (const code of c.clean) assert.deepEqual(at(id, code), [], code); });
}

test('Zendesk: the entry says that a company\'s own use may go on', () => {
  const e = registry.apis.find((a) => a.id === 'zendesk-incremental-third-party');
  assert.match(e.summary, /own internal use may go on/);
});

test('gemini-3.6-flash ends on Google Cloud only: a file that asks with an API key is not told that it ends', () => {
  const reg = withRetirements(registry, JSON.parse(readFileSync(new URL('../data/retirements.json', import.meta.url), 'utf8')));
  const id = 'vertex-gemini-3-6-flash';
  assert.ok(reg.apis.some((a) => a.id === id));
  assert.deepEqual(at(id, 'key = os.environ["GEMINI_API_KEY"]\nmodel = "gemini-3.6-flash"', reg), []);
  assert.deepEqual(at(id, "const ai = new GoogleGenAI({ apiKey: k });\nconst m = 'gemini-3.6-flash';", reg), []);
  assert.deepEqual(at(id, 'client = genai.Client(vertexai=True, project=p)\nmodel = "gemini-3.6-flash"', reg), [2]);
  assert.deepEqual(at(id, 'key = GEMINI_API_KEY\nurl = "https://us-central1-aiplatform.googleapis.com"\nmodel = "gemini-3.6-flash"', reg), [3]);
  assert.deepEqual(at(id, 'model = "gemini-3.6-flash"', reg), [1], 'no sign either way: still named');
});
