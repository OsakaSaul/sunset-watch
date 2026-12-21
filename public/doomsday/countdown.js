// Row 6146: keeps the Doomsday Check countdowns ticking (days and hours left to each end date). No data leaves the page.
(function () {
  function text(ms) {
    var h = Math.floor(ms / 3600000), d = Math.floor(h / 24);
    h = h % 24;
    return d + ' day' + (d === 1 ? '' : 's') + ', ' + h + ' hour' + (h === 1 ? '' : 's');
  }
  function tick() {
    var els = document.querySelectorAll('.cd[data-end]');
    for (var i = 0; i < els.length; i++) {
      var ms = Date.parse(els[i].getAttribute('data-end')) - Date.now();
      els[i].textContent = ms > 0 ? text(ms) : 'ended';
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tick); else tick();
  setInterval(tick, 60000);
})();
