// Stand-in for Firebase Dynamic Links' short link interface (POST .../v1/shortLinks), which ends on 11 January 2027.
// It takes the old request and answers in the old shape, without asking anybody: the new link is the deep link itself, on a
// domain of yours. It is not short. If it must be short, give it to a link service where newLink returns.
// By hand:  const { shortLink } = dynamicLink({ dynamicLinkInfo: { link: 'https://example.com/invite?code=1' } }).body;

// Your own domain for links, the one that carries assetlinks.json and apple-app-site-association. Empty: the domain stays as it was.
export const LINK_DOMAIN = '__LINK_DOMAIN__';

const OLD = /^https?:\/\/firebasedynamiclinks\.googleapis\.com\/v1\/shortLinks(?:[?#]|$)/i;
const isOldCall = (address) => OLD.test(address);

/** The new address for an old deep link. */
export function newLink(link, utm = {}) {
  const u = new URL(link);
  if (!/^https?:$/.test(u.protocol)) throw new TypeError('not a web address');
  if (LINK_DOMAIN) { u.protocol = 'https:'; u.host = LINK_DOMAIN; u.port = ''; }
  for (const [k, v] of Object.entries(utm)) if (v && !u.searchParams.has(k)) u.searchParams.set(k, v);
  return u.toString();
}

const fail = (message) => ({ status: 400, body: { error: { code: 400, message, status: 'INVALID_ARGUMENT' } } });

/** One old request body (object or JSON text). -> { status, body } */
export function dynamicLink(request) {
  let r = request || {};
  if (typeof r === 'string') { try { r = JSON.parse(r); } catch { return fail('Invalid JSON payload received.'); } }
  const info = r.dynamicLinkInfo || {};
  const play = (info.analyticsInfo && info.analyticsInfo.googlePlayAnalytics) || {};
  let link = info.link;
  let utm = { utm_source: play.utmSource, utm_medium: play.utmMedium, utm_campaign: play.utmCampaign, utm_term: play.utmTerm, utm_content: play.utmContent };
  if (r.longDynamicLink) {
    try {
      const q = new URL(r.longDynamicLink).searchParams;
      link = q.get('link');
      utm = Object.fromEntries([...q].filter(([k]) => k.startsWith('utm_')));
    } catch { return fail('Your project does not own Dynamic Links domain'); }
  }
  if (!link) return fail('Link parameter is empty');
  try {
    const made = newLink(link, utm);
    return { status: 200, body: { shortLink: made, previewLink: made, warning: [] } };
  } catch { return fail('Link is not an absolute URL'); }
}

/** In place of fetch(url, init). */
export async function dynamicLinkFetch(input, init) {
  const address = String(input && typeof input === 'object' && 'url' in input ? input.url : input);
  if (!isOldCall(address)) return fetch(input, init);
  const sent = init && init.body !== undefined ? init.body : typeof input === 'object' && typeof input.text === 'function' ? await input.text() : '';
  const { status, body } = dynamicLink(sent);
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}

/** Around axios, axios.post, axios.request or an axios instance: dynamicLinkAxios(axios.post)(url, data, config). */
export function dynamicLinkAxios(original) {
  return async (...given) => {
    const [first, second] = given;
    const config = first && typeof first === 'object' && !(first instanceof URL) ? first : null;
    if (!isOldCall(config ? String(config.url || '') : String(first))) return original(...given);
    const { status, body } = dynamicLink(config ? config.data : second && second.data !== undefined && !second.dynamicLinkInfo ? second.data : second);
    const response = { data: body, status, statusText: status === 200 ? 'OK' : 'Bad Request', headers: { 'content-type': 'application/json' }, config: config || given[2] || {} };
    if (status === 200) return response;
    throw Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, code: 'ERR_BAD_REQUEST', response, config: response.config });
  };
}
