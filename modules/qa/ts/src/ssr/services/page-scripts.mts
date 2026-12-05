// The code that the parity check runs in the browser. Each script is a string, so no build step of
// the caller can rewrite it before Playwright sends it to the page.

/** The attribute of an element whose pixels change on their own: a video, an animation, a live clock. */
export const VOLATILE_ATTR = 'data-lw-volatile';
/** The attribute of the box around a `ClientOnly` fallback. Its content changes at mount, its size must not. */
export const CLIENT_ONLY_ATTR = 'data-lw-client-only';
/** The attribute of the box around a `SessionGate`. */
export const SESSION_GATE_ATTR = 'data-lw-session-gate';
/** The `performance` mark that the client entry sets when hydration ends. */
export const HYDRATED_MARK = 'lw:hydrated';

/**
 * Installed before any script of the page. It counts the nodes removed from `#app` once the
 * parser is done (`readyState` interactive), so the moves of a streamed Suspense boundary during
 * the parse do not count. A removal inside a `ClientOnly` box is its mount, not hydration.
 */
export const OBSERVER_SCRIPT = `(() => {
  const state = { removed: 0, samples: [], counting: false };
  window.__lwParity = state;
  const elementOf = (n) => (n.nodeType === 1 ? n : n.parentElement);
  const counts = (target) => {
    const el = elementOf(target);
    return !!el && !!el.closest('#app') && !el.closest('[${CLIENT_ONLY_ATTR}]');
  };
  const name = (n) => (n.nodeType === 1 ? '<' + n.nodeName.toLowerCase() + '>' : n.nodeType === 3 ? 'text "' + String(n.textContent).slice(0, 40) + '"' : n.nodeName);
  const take = (records) => {
    if (!state.counting) return;
    for (const r of records) {
      if (r.type !== 'childList' || r.removedNodes.length === 0 || !counts(r.target)) continue;
      state.removed += r.removedNodes.length;
      if (state.samples.length < 5) state.samples.push(name(r.removedNodes[0]));
    }
  };
  const observer = new MutationObserver(take);
  observer.observe(document, { childList: true, subtree: true });
  state.flush = () => take(observer.takeRecords());
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return;
    observer.takeRecords();
    state.counting = true;
  });
})();`;

/** Evaluates to `{ removed, samples }`: what `OBSERVER_SCRIPT` counted so far. */
export const REMOVED_EXPRESSION = `(() => {
  const s = window.__lwParity;
  if (!s) return { removed: 0, samples: [], installed: false };
  s.flush();
  return { removed: s.removed, samples: s.samples.slice(), installed: true };
})()`;

/** The page box of an element; a `display: contents` element gets the box of its content. */
const BOX_FUNCTION = `const box = (el) => {
    let r = el.getBoundingClientRect();
    if (getComputedStyle(el).display === 'contents') {
      const range = document.createRange();
      range.selectNodeContents(el);
      r = range.getBoundingClientRect();
    }
    return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
  };`;

/** Evaluates to the boxes of the volatile and `ClientOnly` elements, and whether the hydration mark is set. */
export const MEASURE_EXPRESSION = `(() => {
  ${BOX_FUNCTION}
  const all = (attr) => Array.from(document.querySelectorAll('[' + attr + ']')).map(box);
  const marked = typeof performance !== 'undefined' && performance.getEntriesByName('${HYDRATED_MARK}', 'mark').length > 0;
  return { volatile: all('${VOLATILE_ATTR}'), clientOnly: all('${CLIENT_ONLY_ATTR}'), hydrated: marked };
})()`;

/** Evaluates to true once every font of the document has loaded. */
export const FONTS_EXPRESSION = `document.fonts ? document.fonts.ready.then(() => true) : true`;

/**
 * Keeps each element of `#app` outside a `SessionGate` and evaluates to its box. `MOVED_EXPRESSION`
 * then reads the same elements again. An element that holds a gate is its frame: its size follows
 * the gate, so only its position counts.
 */
export const KEEP_BOXES_EXPRESSION = `(() => {
  ${BOX_FUNCTION}
  const kept = Array.from(document.querySelectorAll('#app *')).filter((el) => !el.closest('[${SESSION_GATE_ATTR}]'));
  window.__lwParityKept = kept.map((el) => ({ el, box: box(el), frame: el.querySelector('[${SESSION_GATE_ATTR}]') !== null }));
  return kept.length;
})()`;

/** Evaluates to the number of kept elements that left the document or moved by more than half a pixel. */
export const MOVED_EXPRESSION = `(() => {
  ${BOX_FUNCTION}
  const kept = window.__lwParityKept || [];
  const far = (a, b) => Math.abs(a - b) > 0.5;
  return kept.filter(({ el, box: before, frame }) => {
    if (!el.isConnected) return true;
    const now = box(el);
    if (far(now.x, before.x) || far(now.y, before.y)) return true;
    return !frame && (far(now.width, before.width) || far(now.height, before.height));
  }).length;
})()`;
