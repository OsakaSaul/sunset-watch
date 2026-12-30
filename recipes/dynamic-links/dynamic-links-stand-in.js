// Stand-in for @react-native-firebase/dynamic-links, which ends on 11 January 2027. Same calls, no server behind them:
// a link that opens the app is read through React Native's own Linking, and a "new link" is the deep link itself on a domain
// of yours. What it cannot do: open the right screen after a first installation, make links short, count clicks.
import { Linking } from 'react-native';

// Your own domain for links, the one that carries assetlinks.json and apple-app-site-association.
// Empty: every https address that opens the app counts, and new links keep the domain of the deep link.
export const LINK_DOMAIN = '__LINK_DOMAIN__';

export const ShortLinkType = { SHORT: 'SHORT', UNGUESSABLE: 'UNGUESSABLE', DEFAULT: 'DEFAULT' };

const PARTS = /^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i;

function received(url) {
  const m = PARTS.exec(String(url || ''));
  if (!m || (LINK_DOMAIN && m[2].toLowerCase() !== LINK_DOMAIN)) return null;
  const utmParameters = {};
  for (const part of (m[4] || '').slice(1).split('&')) {
    const [k, v = ''] = part.split('=');
    if (/^utm_/.test(k)) { try { utmParameters[k] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch { utmParameters[k] = v; } }
  }
  return { url: String(url), minimumAppVersion: null, utmParameters };
}

function made(params) {
  const m = PARTS.exec(String((params && params.link) || ''));
  if (!m) throw new Error("firebase.dynamicLinks().buildLink(*) 'dynamicLinksParams.link' must be a valid web address.");
  const a = (params && params.analytics) || {};
  const utm = [['utm_campaign', a.campaign], ['utm_source', a.source], ['utm_medium', a.medium], ['utm_term', a.term], ['utm_content', a.content]]
    .filter(([k, v]) => v && !new RegExp(`[?&]${k}=`).test(m[4] || '')).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const query = [(m[4] || '').slice(1), utm].filter(Boolean).join('&');
  return `${LINK_DOMAIN ? `https://${LINK_DOMAIN}` : `${m[1]}://${m[2]}`}${m[3] || '/'}${query ? `?${query}` : ''}${m[5] || ''}`;
}

const service = {
  /** The link that started the app, or null. */
  async getInitialLink() { return received(await Linking.getInitialURL()); },
  /** Links that arrive while the app runs. -> a function that stops listening */
  onLink(listener) {
    const on = Linking.addEventListener('url', (event) => { const link = received(event && event.url); if (link) listener(link); });
    return () => on.remove();
  },
  async buildLink(params) { return made(params); },
  async buildShortLink(params) { return made(params); },
  async resolveLink(url) {
    const link = received(url);
    if (!link) throw Object.assign(new Error('[dynamicLinks/not-found] Dynamic link not found'), { code: 'dynamicLinks/not-found' });
    return link;
  },
  async performDiagnostics() {},
};

export default function dynamicLinks() { return service; }
dynamicLinks.ShortLinkType = ShortLinkType;

// The newer way to call it: getInitialLink(getDynamicLinks())
export const getDynamicLinks = () => service;
export const getInitialLink = (links) => links.getInitialLink();
export const onLink = (links, listener) => links.onLink(listener);
export const buildLink = (links, params) => links.buildLink(params);
export const buildShortLink = (links, params) => links.buildShortLink(params);
export const resolveLink = (links, url) => links.resolveLink(url);
export const performDiagnostics = (links) => links.performDiagnostics();
