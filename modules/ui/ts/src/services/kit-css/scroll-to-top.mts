// The rules of the scroll-to-top button.
import { FEEDBACK, type KitCssPart, RAISED } from './shared.mts';

export const SCROLL_TO_TOP_PART: KitCssPart = {
  name: 'scroll-to-top',
  components: ['scroll-to-top'],
  contexts: [],
  css: `.lw-scroll-to-top {
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: var(--lw-hit, 44px);
  height: var(--lw-hit, 44px);
  padding: 0;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-full);
  background: ${RAISED};
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  cursor: pointer;
  visibility: hidden;
  opacity: 0;
  transform: translateY(8px);
  transition: ${FEEDBACK}, opacity 120ms ease, visibility 120ms;
}
/* A page with a bottom bar sets --lw-scroll-to-top-offset to the height of that bar. */
.lw-scroll-to-top--fixed { position: fixed; inset-block-end: calc(16px + var(--lw-scroll-to-top-offset, 0px) + var(--lw-inset-bottom, env(safe-area-inset-bottom, 0px))); inset-inline-end: 16px; z-index: var(--lw-layer-nav, 40); }
.lw-scroll-to-top[data-shown] { visibility: visible; opacity: 1; transform: none; }
.lw-scroll-to-top svg { width: 20px; height: 20px; }
.lw-scroll-to-top:hover, .lw-scroll-to-top[data-shown]:active { background: var(--lw-color-surface-container-highest); }
.lw-scroll-to-top[data-shown]:active { transform: translateY(1px); }
.lw-scroll-to-top:focus-visible { outline: none; box-shadow: var(--lw-focus-ring), var(--lw-shadow-3); }
@media (prefers-reduced-motion: reduce) {
  .lw-scroll-to-top { transform: none; transition: none; }
  .lw-scroll-to-top[data-shown]:active { transform: none; }
}
`,
};
