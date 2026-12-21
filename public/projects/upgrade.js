// Row 6169: the upgrade prompt shown right where a free limit is hit. The page never navigates away: the payment page
// opens in a new tab, and "Compare plans" opens scriptsold.com/pricing in a new tab. Prices are shown on /pricing only.
import { callApi } from '/scan/lib/api.js';

const NAMES = { pro: 'Pro', team: 'Team' };

function node(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

/** Opens the Stripe payment page for a plan in a new tab. -> { ok, status, error }. 401 = not signed in. */
export async function startCheckout(win, plan, cycle = 'monthly', { sameTab = false } = {}) {
  // The tab is opened inside the click, so the browser does not block it; it is pointed at Stripe once the page exists.
  const tab = sameTab ? null : win.open('', '_blank');
  const r = await callApi(win, 'POST', '/projects/api/billing/checkout', { plan, cycle });
  if (r.ok && r.data.url) {
    if (tab) { tab.opener = null; tab.location.href = r.data.url; } else win.location.href = r.data.url;
    return { ok: true };
  }
  if (tab) tab.close();
  return r;
}

/** An inline upgrade line: the message, an Upgrade button and a Compare plans link. data = the API's 403 body. */
export function upgradeLine(win, message, upgrade) {
  const plan = upgrade && NAMES[upgrade.plan] ? upgrade.plan : 'pro';
  const box = node('span', { class: 'upgrade' });
  if (message) box.append(`${message} `);
  const st = node('span', { role: 'status' });
  const b = node('button', { type: 'button', class: 'btn', title: `Open the ${NAMES[plan]} payment page in a new tab (Stripe)` }, `Upgrade to ${NAMES[plan]}`);
  b.addEventListener('click', async () => {
    b.disabled = true;
    st.textContent = ' Opening the payment page in a new tab...';
    const r = await startCheckout(win, plan);
    b.disabled = false;
    st.textContent = r.ok ? ' The payment page is open in a new tab. Your plan changes here as soon as it is paid.' : ` ${r.error}`;
  });
  box.append(b, ' ', node('a', { href: '/pricing', target: '_blank', rel: 'noopener', title: 'What Free, Pro and Team include (opens in a new tab)' }, 'Compare plans'), st);
  return box;
}

/** Puts an API answer into a status element: the error text, plus the upgrade line when the answer carries one. */
export function sayResult(win, el, r) {
  el.textContent = '';
  if (r && r.data && r.data.upgrade) el.append(upgradeLine(win, r.error || r.data.watch_note || '', r.data.upgrade));
  else el.textContent = (r && r.error) || '';
}
