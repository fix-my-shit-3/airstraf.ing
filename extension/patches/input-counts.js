
;(() => {
  if (typeof window === 'undefined' || window.__AIRSTRAF_INPUT_COUNTS__) return;
  const counts = {};
  for (const type of ['keydown', 'keyup', 'mousemove']) {
    const row = counts[type] = {trusted: 0, synthetic: 0};
    window.addEventListener(type, event => {
      row[event.isTrusted ? 'trusted' : 'synthetic']++;
    }, {capture: true, passive: true});
  }
  window.__AIRSTRAF_INPUT_COUNTS__ = counts;
})();
