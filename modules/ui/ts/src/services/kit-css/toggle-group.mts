// The rules of the toggle group.
import { FOCUS_RING, type KitCssPart, layer, outlineControl, outlineStates } from './shared.mts';
import { hitBand } from './touch.mts';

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
/* One track, with the pressed item as a raised segment. The items share the width, and a long label wraps. */
.lw-toggle-group--segmented { display: inline-grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 2px; box-sizing: border-box; max-width: 100%; padding: 3px; border-radius: var(--lw-radius-md); background: light-dark(var(--lw-color-surface-container-high), var(--lw-color-surface-container)); }
.lw-toggle-group--full { display: grid; width: 100%; }
.lw-toggle-group--segmented .lw-toggle-group__item { position: relative; box-sizing: border-box; width: 100%; min-width: 0; height: auto; min-height: 30px; padding: 4px 14px; border-color: transparent; border-radius: calc(var(--lw-radius-md) - 3px); color: var(--lw-color-on-surface-variant); font-weight: 500; line-height: 18px; white-space: normal; }
.lw-toggle-group--segmented .lw-toggle-group__item:hover { background: ${layer('hover')}; color: var(--lw-color-on-surface); }
.lw-toggle-group--segmented .lw-toggle-group__item--on, .lw-toggle-group--segmented .lw-toggle-group__item--on:hover { background: light-dark(var(--lw-color-surface-container-lowest), var(--lw-color-surface-container-highest)); box-shadow: var(--lw-shadow-card); color: var(--lw-color-on-surface); }
.lw-toggle-group--segmented .lw-toggle-group__item:focus-visible ${FOCUS_RING}
.lw-toggle-group--segmented .lw-toggle-group__item--unavailable { border-color: var(--lw-color-outline-variant); }
/* The tooltip of an item is a box around it. */
.lw-toggle-group--segmented > :not(.lw-toggle-group__item) { display: grid; min-width: 0; }
/* A row that folds shows that it does not fit, so its items do not wrap. */
.lw-toggle-group--segmented.lw-toggle-group--fold { grid-auto-columns: minmax(max-content, 1fr); }
.lw-toggle-group--segmented.lw-toggle-group--full.lw-toggle-group--fold { width: 100%; }
${hitBand('.lw-toggle-group--segmented .lw-toggle-group__item')}
/* The row keeps one line, so its width against the width of its place shows when it does not fit. */
.lw-toggle-group--fold { flex-wrap: nowrap; width: max-content; min-width: 0; max-width: 100%; }
.lw-toggle-group__select { flex: 1; min-width: 0; }
@media (prefers-reduced-motion: reduce) {
  .lw-toggle-group__item { transition: none; }
  .lw-toggle-group__item:active { transform: none; }
}
`,
};
