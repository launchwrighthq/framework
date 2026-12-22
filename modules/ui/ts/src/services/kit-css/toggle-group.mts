// The rules of the toggle group.
import { FOCUS_RING, type KitCssPart, layer, outlineControl, outlineStates } from './shared.mts';

export const TOGGLE_GROUP_PART: KitCssPart = {
  name: 'toggle-group',
  components: ['toggle-group'],
  contexts: [],
  css: `${outlineControl('.lw-toggle-group__item')}
${outlineStates(['.lw-toggle-group__item'])}
.lw-toggle-group__item:focus-visible ${FOCUS_RING}
.lw-toggle-group { display: inline-flex; flex-wrap: wrap; gap: 8px; }
.lw-toggle-group__item { font-weight: 400; }
.lw-toggle-group__item:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-toggle-group__item--on { border-color: var(--lw-color-primary); background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); font-weight: 500; }
.lw-toggle-group__item--on:hover { background: color-mix(in srgb, var(--lw-color-primary-container), var(--lw-color-on-primary-container) var(--lw-state-hover)); }
.lw-toggle-group__item--on:active { background: color-mix(in srgb, var(--lw-color-primary-container), var(--lw-color-on-primary-container) var(--lw-state-pressed)); }
.lw-toggle-group__item--icon { display: inline-grid; place-items: center; width: 32px; padding: 0; }
.lw-toggle-group__item--icon svg { width: 16px; height: 16px; }
.lw-toggle-group__item--unavailable { border-style: dashed; opacity: 0.5; cursor: not-allowed; }
.lw-toggle-group__item--unavailable:hover, .lw-toggle-group__item--unavailable:active { background: transparent; transform: none; }
/* A form row, as tall as an input. */
.lw-toggle-group--field .lw-toggle-group__item { height: 36px; border-color: var(--lw-color-outline); }
.lw-toggle-group--field .lw-toggle-group__item--icon { width: 36px; }
.lw-toggle-group--field .lw-toggle-group__item--on { border-color: var(--lw-color-primary); }
/* One frame around small items. */
.lw-toggle-group--compact { gap: 2px; box-sizing: border-box; padding: 1px; border: 1px solid var(--lw-color-outline-variant); border-radius: 10px; }
.lw-toggle-group--compact .lw-toggle-group__item { height: 28px; padding: 0 8px; border-color: transparent; border-radius: 8px; color: var(--lw-color-on-surface-variant); }
.lw-toggle-group--compact .lw-toggle-group__item--icon { width: 28px; padding: 0; }
.lw-toggle-group--compact .lw-toggle-group__item:hover { background: ${layer('hover')}; color: var(--lw-color-on-surface); }
.lw-toggle-group--compact .lw-toggle-group__item--on, .lw-toggle-group--compact .lw-toggle-group__item--on:hover { background: var(--lw-color-surface-container-highest); color: var(--lw-color-on-surface); }
.lw-toggle-group--compact .lw-toggle-group__item--unavailable { border-color: var(--lw-color-outline-variant); }
/* The row keeps one line, so its width against the width of its place shows when it does not fit. */
.lw-toggle-group--fold { flex-wrap: nowrap; width: max-content; min-width: 0; max-width: 100%; }
.lw-toggle-group__select { flex: 1; min-width: 0; }
@media (prefers-reduced-motion: reduce) {
  .lw-toggle-group__item { transition: none; }
  .lw-toggle-group__item:active { transform: none; }
}
`,
};
