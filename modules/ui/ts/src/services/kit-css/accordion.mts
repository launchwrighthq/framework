// The rules of the accordion.
import { HIT, type KitCssPart, layer } from './shared.mts';
import { FOLD, PACE } from './touch.mts';

export const ACCORDION_PART: KitCssPart = {
  name: 'accordion',
  components: ['accordion'],
  contexts: [],
  css: `.lw-accordion { min-width: 0; overflow: hidden; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); font: 14px/1.5 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-accordion__item + .lw-accordion__item { border-top: 1px solid var(--lw-color-outline-variant); }
.lw-accordion__heading { margin: 0; font: inherit; }
.lw-accordion__trigger { box-sizing: border-box; display: flex; align-items: center; gap: 12px; width: 100%; min-height: max(48px, ${HIT}); padding: 10px 16px; border: 0; background: none; color: inherit; font: 500 14px/20px var(--lw-font-sans); text-align: start; cursor: pointer; transition: background-color ${PACE}; }
.lw-accordion__trigger:hover:not(:disabled) { background: ${layer('hover')}; }
.lw-accordion__trigger:active:not(:disabled) { background: ${layer('pressed')}; }
/* The ring goes inside the button, because the frame clips what is outside it. */
.lw-accordion__trigger:focus-visible { outline: 2px solid var(--lw-color-primary); outline-offset: -2px; border-radius: var(--lw-radius-md); }
.lw-accordion__trigger:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-accordion__title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.lw-accordion__end { display: inline-flex; flex: none; align-items: center; }
.lw-accordion__chevron { flex: none; width: 16px; height: 16px; color: var(--lw-color-on-surface-variant); transition: transform ${FOLD}; }
.lw-accordion__trigger[aria-expanded="true"] > .lw-accordion__chevron { transform: rotate(180deg); }
.lw-accordion__panel[hidden] { display: none; }
.lw-accordion__body { padding: 2px 16px 16px; color: var(--lw-color-on-surface-variant); overflow-wrap: anywhere; }
/* The panel opens and folds to its own height. A browser without interpolate-size shows it at once. */
@supports (interpolate-size: allow-keywords) {
  .lw-accordion__panel { interpolate-size: allow-keywords; transition: height ${FOLD}, display var(--lw-motion, 200ms) allow-discrete; animation: lw-accordion-open ${FOLD}; }
  .lw-accordion__panel[hidden] { height: 0; overflow: clip; animation: none; }
}
@keyframes lw-accordion-open { from { height: 0; overflow: clip; } to { overflow: clip; } }
@media (prefers-reduced-motion: reduce) {
  .lw-accordion__trigger, .lw-accordion__chevron, .lw-accordion__panel { transition: none; animation: none; }
}
`,
};
