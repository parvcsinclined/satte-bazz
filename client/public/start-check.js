// Runs before the game and in every browser, however old. If the game does not appear, this says why in plain words.
(function () {
  var OLD = 'This browser is too old for the game. Please open the link in the newest Chrome, Safari or Firefox.';
  function say(text) { if (window.satteWaits) return; var p = document.getElementById('boot'); if (p) p.textContent = text; }
  if (typeof BigInt === 'undefined' || typeof WebSocket === 'undefined' || typeof ResizeObserver === 'undefined' || !('noModule' in document.createElement('script')) || !window.CSS || !CSS.supports('inset', '0')) { say(OLD); return; }
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'SCRIPT') say('A part of the game did not arrive. Check your connection and reload the page.');
    else if (/SyntaxError/.test(e.message || '')) say(OLD);
    else if (e.message) say('The game could not start here. Please reload the page, or try another browser.');
  }, true);
  setTimeout(function () { say('Still loading. The connection seems to be slow.'); }, 9000);
  setTimeout(function () { say('This takes too long. Check your connection and reload the page.'); }, 30000);
})();
