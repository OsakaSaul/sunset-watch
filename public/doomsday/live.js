// Row 6151: the live Doomsday Check. On a threat dossier that is still being checked, run each part now (in parallel),
// fill in its line as it finishes, say so plainly when a part takes longer than 20 seconds, and show the verdict when
// every part has answered. Same-site POSTs only, through lib/api.js (the one file that calls fetch).
import { callApi } from '/scan/lib/api.js';   // routed on scriptsold.com (alias of /lib/api.js)
(function () {
  // Row 6194: also the one-line card that reads the site (neglect signs, tool stack) on a finished dossier.
  var box = document.getElementById('live') || document.getElementById('live-stack');
  if (!box) return;
  var domain = box.getAttribute('data-domain');
  var head = document.getElementById('live-head');
  var SLOW = {
    records: 'Still looking up its records: about 1 more minute. This page updates by itself.',
    status: 'Its status page is slow to answer: about 30 more seconds.',
    pages: 'Reading its pricing, docs and changelog pages: about 1 minute. This page updates by itself.',
    stack: 'Reading its website, code and email records: about 1 minute. This page updates by itself.'
  };
  var rows = Array.prototype.slice.call(box.querySelectorAll('li[data-part]'));
  var pending = rows.filter(function (li) { return li.getAttribute('data-state') === 'todo'; });
  if (!pending.length) return;
  // Row 6308: the page arrives in a plain "not read yet" state; switch to the running words now that the check really runs.
  var kicker = document.getElementById('live-kicker');
  if (kicker && kicker.getAttribute('data-running')) kicker.textContent = kicker.getAttribute('data-running');
  if (head && head.getAttribute('data-running')) head.textContent = head.getAttribute('data-running');
  pending.forEach(function (li) { var el = li.querySelector('.pl'); if (el) el.textContent = /^(pages|stack)$/.test(li.getAttribute('data-part')) ? 'reading…' : 'checking…'; });
  var left = pending.length;
  function line(li, text, state) {
    var el = li.querySelector('.pl');
    if (el) el.textContent = text;
    if (state) li.setAttribute('data-state', state);
  }
  function finished() {
    left -= 1;
    if (left > 0) return;
    if (head) head.textContent = 'Done. Showing the verdict now.';
    var url = new URL(window.location.href);
    url.searchParams.set('tried', '1');
    setTimeout(function () { window.location.replace(url.pathname + url.search); }, 700);
  }
  pending.forEach(function (li) {
    var part = li.getAttribute('data-part');
    var slow = setTimeout(function () { line(li, SLOW[part] || 'Still working: about 1 more minute. This page updates by itself.'); }, 20000);
    callApi(window, 'POST', '/doomsday/' + encodeURIComponent(domain) + '/part/' + part)
      .then(function (r) { return r.ok ? r.data : { state: 'failed', line: 'Did not finish this time. We read it again within a day.' }; })
      .then(function (j) { clearTimeout(slow); line(li, (j && j.line) || 'done', (j && j.state) || 'done'); finished(); });
  });
})();
