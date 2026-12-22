// Release 12-23: the one main menu of every scriptsold.com page this Worker serves (the Worker's own pages and the files
// the build writes). One word for each thing, the same order everywhere; tests/main-nav.test.js checks every page.
// watch.scriptsold.com (Sunset Watch) keeps its own menu: it is the calendar and graveyard site.
export const MAIN_NAV = [
  { key: 'scan', href: '/scan/', text: 'Scan', title: 'Scan code, dependency files, a repository or a website' },
  { key: 'projects', href: '/projects/', text: 'Projects', title: 'Your saved projects, what each depends on, moves and client sites' },
  { key: 'calendar', href: 'https://watch.scriptsold.com/calendar/', text: 'Calendar', title: 'Every announced API shutdown date, soonest first' },
  { key: 'notices', href: '/notices', text: 'Vendor notices', title: 'Shutdown and change notices posted by the vendors themselves' },
  { key: 'pricing', href: '/pricing', text: 'Pricing', title: 'Free, Pro and Team, and the one-off exit-plan pack' },
];

/** The menu as HTML; current is the key of the page's own item (it gets aria-current), or '' for none. noPricing: the
 * agencies page, which row 6043 keeps free of prices and of any link to them. */
export function mainNav(current = '', { noPricing = false } = {}) {
  return `<nav aria-label="Main"><ul>${MAIN_NAV.filter((n) => !(noPricing && n.key === 'pricing')).map((n) => `<li><a href="${n.href}"${n.key === current ? ' aria-current="page"' : ''} title="${n.title}">${n.text}</a></li>`).join('')}</ul></nav>`;
}
