// The rules of the collapsible.
import { EASE, FEEDBACK, FOCUS_RING, type KitCssPart, layer, MOTION } from './shared.mts';

export const COLLAPSIBLE_PART: KitCssPart = {
  name: 'collapsible',
  components: ['collapsible'],
  contexts: [],
  css: `.lw-collapsible { min-width: 0; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); font: 14px/1.5 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-collapsible__trigger { box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; min-height: 38px; padding: 8px 11px; border: 0; border-radius: calc(var(--lw-radius-sm) - 1px); background: none; color: inherit; font: 500 14px/1.4 var(--lw-font-sans); text-align: start; cursor: pointer; transition: ${FEEDBACK}; }
.lw-collapsible__trigger:hover { background: ${layer('hover')}; }
.lw-collapsible__trigger:active { background: ${layer('pressed')}; }
.lw-collapsible__trigger:focus-visible ${FOCUS_RING}
.lw-collapsible__trigger[aria-expanded="true"] { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.lw-collapsible__chevron { flex: none; width: 16px; height: 16px; color: var(--lw-color-on-surface-variant); transition: transform ${MOTION.base} ${EASE.both}; }
.lw-collapsible__trigger[aria-expanded="true"] > .lw-collapsible__chevron { transform: rotate(90deg); }
.lw-collapsible__title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.lw-collapsible__end { display: inline-flex; flex: none; align-items: center; gap: 8px; }
.lw-collapsible__panel[hidden] { display: none; }
.lw-collapsible__body { padding: 16px 11px; border-top: 1px solid var(--lw-color-outline-variant); }
/* The panel opens and folds to its own height. A browser without interpolate-size shows it at once. */
@supports (interpolate-size: allow-keywords) {
  .lw-collapsible__panel { interpolate-size: allow-keywords; transition: height ${MOTION.base} ${EASE.both}, display ${MOTION.base} allow-discrete; animation: lw-collapsible-open ${MOTION.base} ${EASE.both}; }
  .lw-collapsible__panel[hidden] { height: 0; overflow: clip; animation: none; }
}
@keyframes lw-collapsible-open { from { height: 0; overflow: clip; } to { overflow: clip; } }
@media (prefers-reduced-motion: reduce) {
  .lw-collapsible__trigger, .lw-collapsible__chevron, .lw-collapsible__panel { transition: none; animation: none; }
}
`,
};
