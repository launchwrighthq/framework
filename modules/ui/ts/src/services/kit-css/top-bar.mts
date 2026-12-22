// The rules of the top bar.
import type { KitCssPart } from './shared.mts';

const GROUND = 'light-dark(var(--lw-color-surface-container-lowest), var(--lw-color-surface-container-low))';

export const TOP_BAR_PART: KitCssPart = {
  name: 'top-bar',
  components: ['top-bar'],
  contexts: [],
  css: `.lw-top-bar {
  box-sizing: border-box;
  flex: none;
  min-width: 0;
  padding: var(--lw-inset-top, env(safe-area-inset-top, 0px)) 16px 0;
  border-bottom: 1px solid transparent;
  background: ${GROUND};
  color: var(--lw-color-on-surface);
  font: 14px/1.4 var(--lw-font-sans);
  transition: background-color var(--lw-motion, 200ms) var(--lw-ease, ease), border-color var(--lw-motion, 200ms) var(--lw-ease, ease);
}
.lw-top-bar--sticky { position: sticky; top: 0; z-index: var(--lw-layer-nav, 40); }
.lw-top-bar--clear { background: transparent; }
.lw-top-bar[data-scrolled] { border-bottom-color: var(--lw-color-outline-variant); background: ${GROUND}; }
.lw-top-bar__row { display: flex; align-items: center; gap: 12px; min-height: 56px; }
.lw-top-bar__start, .lw-top-bar__end { display: flex; flex: none; align-items: center; gap: 8px; }
.lw-top-bar__title { flex: 1; min-width: 0; overflow: hidden; font-weight: 600; font-size: 16px; line-height: 24px; text-overflow: ellipsis; white-space: nowrap; }
.lw-top-bar__title > :is(h1, h2, h3) { margin: 0; overflow: hidden; font: inherit; text-overflow: ellipsis; }
.lw-top-bar__end { margin-inline-start: auto; }
/* Both sides take the same width, so the title stands in the middle of the bar. */
.lw-top-bar--center > .lw-top-bar__row { display: grid; grid-template-columns: minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr); }
.lw-top-bar--center .lw-top-bar__title { grid-column: 2; text-align: center; }
.lw-top-bar--center .lw-top-bar__end { grid-column: 3; }
.lw-top-bar__below { min-width: 0; padding-bottom: 8px; }
@media (prefers-reduced-motion: reduce) {
  .lw-top-bar { transition: none; }
}
`,
};
