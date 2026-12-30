// ph.js v1.0 (cc_tasks row 6117, 2026-12-21): launch-week PostHog funnel for the Scriptsold launch pages (/doomsday, /prescience,
// /aftergame, /how-to-escape-a-dead-api). Same PostHog set-up as scriptsold-analytics (project 295721, cookieless: persistence
// memory, no session recording, no surveys, site=scriptsold.com; skipped for Global Privacy Control, Do Not Track, frames and the
// ?clarity_optout=1 opt-out). Served from /scan/ (a Sunset Watch route) because these pages are Worker pages, which the
// analytics Worker never sees. Events carry page paths, outcomes and flags only, never what was typed or pasted.
//   window.mfTrackQ.push([name, props])   queued until PostHog loads, then sent
//   try_box_submit  a form marked data-ph-box (or the Doomsday box) is sent; try_box_result  data-ph-result on <main> or a page's own call
//   signup_start    a press on a watch / sign-up link (/projects/?watch_..., /signin)
(function () {
  try {
    if (window.self !== window.top || window.__foxPhLaunch) return;
    if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
    // ?clarity_optout=1 turns off PostHog and Clarity in this browser, the same key the analytics Worker (scriptsold-analytics) uses
    var oq = new URLSearchParams(location.search).get('clarity_optout');
    if (oq === '1') localStorage.setItem('mf_clarity_optout', '1'); else if (oq === '0') localStorage.removeItem('mf_clarity_optout');
    if (localStorage.getItem('mf_clarity_optout') === '1') return;
  } catch (_) { return; }
  window.__foxPhLaunch = 1;
  var q = window.mfTrackQ = window.mfTrackQ || [];
  var page = (location.pathname.match(/^\/(doomsday|prescience|aftergame|how-to-escape-a-dead-api|google-custom-search|openai-tts-whisper|firebase-dynamic-links|gemini-flash-vertex|openai-gpt-image-2|gpt-4o)/) || [])[0] || location.pathname;
  var fromPH = false, ref = null;
  try {
    var sp = new URLSearchParams(location.search);
    ref = (sp.get('ref') || '').toLowerCase() || null;
    var src = (sp.get('utm_source') || '').toLowerCase();
    var rh = ''; try { rh = new URL(document.referrer).hostname.toLowerCase(); } catch (_) {}
    fromPH = ref === 'producthunt' || src === 'producthunt' || rh === 'producthunt.com' || /\.producthunt\.com$/.test(rh);
  } catch (_) {}
  // the address sent keeps only ref and utm_* (a box's search terms, a sign-in link's token or #hash never leave the page)
  function cleanUrl(u) {
    try { var x = new URL(u); if (x.hostname.slice(-14) !== 'scriptsold.com') return x.origin + x.pathname; var k = new URLSearchParams(); x.searchParams.forEach(function (v, n) { if (n === 'ref' || /^utm_[a-z]+$/.test(n)) k.set(n, v.slice(0, 60)); }); var s = k.toString(); return x.origin + x.pathname + (s ? '?' + s : ''); } catch (_) { return ''; }
  }
  function track(name, props) { try { var p = props || {}; p.page = p.page || page; q.push([name, p]); } catch (_) {} }
  window.scriptsoldTrack = track;
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (!f || !f.matches) return;
    if (f.matches('form.box')) {
      // Doomsday's box leaves the page: its campaign tags go along (the server keeps them on the result page), and the send waits
      // a moment so the count is not lost with the page.
      try { var tags = new URLSearchParams(); new URLSearchParams(location.search).forEach(function (v, n) { if (n === 'ref' || /^utm_[a-z]+$/.test(n)) tags.set(n, v); }); var ts = tags.toString(); if (ts) { var a0 = new URL(f.action, location.href); ts.split('&').forEach(function (kv) { var p = kv.split('='); a0.searchParams.set(decodeURIComponent(p[0]), decodeURIComponent(p[1] || '')); }); f.action = a0.pathname + a0.search; } } catch (_) {}
      track('try_box_submit', { box: 'doomsday' });
      if (window.posthog && window.posthog.__loaded && !f.__phSent) { f.__phSent = 1; e.preventDefault(); setTimeout(function () { f.submit(); }, 300); }
    } else if (f.matches('[data-ph-box]')) track('try_box_submit', { box: f.getAttribute('data-ph-box') });
    else if (/^\/projects\//.test(f.getAttribute('action') || '')) track('signup_start', { kind: 'watch_game' });
  }, true);
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var h = a.getAttribute('href') || '';
    if (/\/projects\/\?watch_|\/signin(\b|\/|\?)/.test(h)) track('signup_start', { kind: /watch_company/.test(h) ? 'watch_company' : /watch_game/.test(h) ? 'watch_game' : 'signin' });
  }, true);
  function boot() {
    if (window.__foxPhLaunchBoot) return;
    window.__foxPhLaunchBoot = 1;
    var s = document.createElement('script');
    s.async = true; s.crossOrigin = 'anonymous'; s.src = 'https://us-assets.i.posthog.com/static/array.js';
    s.onerror = function () { try { s.remove(); } catch (_) {} };
    s.onload = function () {
      try {
        window.posthog.init('phc_zb0z3nUuGf7AcrLw4hFUutNJon8qjiXlBdZ9Z4taJUQ', {
          api_host: 'https://us.i.posthog.com', persistence: 'memory', person_profiles: 'identified_only',
          disable_session_recording: true, disable_surveys: true, capture_pageview: true, autocapture: true,
          before_send: function (ev) { try { if (ev && ev.properties) { if (!ev.properties.site) ev.properties.site = 'scriptsold.com'; ['$current_url', '$referrer', '$initial_current_url'].forEach(function (k) { if (typeof ev.properties[k] === 'string') ev.properties[k] = cleanUrl(ev.properties[k]); }); } } catch (_) {} return ev; },
          loaded: function (ph) {
            try { var reg = { site: 'scriptsold.com', from_producthunt: fromPH, launch_page: page }; if (ref && /^[a-z0-9._-]{1,40}$/.test(ref)) reg.first_ref = ref; ph.register(reg); } catch (_) {}
            try {
              var send = function (ev) { try { if (ev && typeof ev[0] === 'string') ph.capture(ev[0], ev[1] || {}); } catch (_) {} };
              while (q.length) send(q.shift());
              q.push = function (ev) { send(ev); return 0; };
            } catch (_) {}
          }
        });
      } catch (_) {}
    };
    (document.head || document.documentElement).appendChild(s);
  }
  function ready() {
    try { var m = document.querySelector('[data-ph-result]'); if (m) track('try_box_result', { outcome: m.getAttribute('data-ph-result') }); } catch (_) {}
    // the box submits by leaving the page: start PostHog at once on a launch page so the press is not lost
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(boot, { timeout: 2000 }); else setTimeout(boot, 800);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true }); else ready();
})();
