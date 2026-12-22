// The rules of the select and of the option list that the three selects open.
import { FOCUS_RING, type KitCssPart, layer } from './shared.mts';

export const SELECT_PART: KitCssPart = {
  name: 'select',
  components: ['select', 'option-list'],
  contexts: [],
  css: `.lw-select__field:focus-visible ${FOCUS_RING}
.lw-select { display: grid; gap: 4px; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-select__label { font-weight: 500; }
.lw-select__label--hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.lw-select__field {
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent);
  color: var(--lw-color-on-surface);
  font: inherit;
}
.lw-select__field:focus-visible { border-color: var(--lw-color-primary); }
.lw-select__field[aria-expanded="true"] { border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); outline: none; }
.lw-select__field:has(> option[data-empty]:checked) { color: var(--lw-color-on-surface-variant); }
.lw-select__control { position: relative; display: grid; }
.lw-select__control > .lw-select__field { appearance: none; padding-right: 36px; text-overflow: ellipsis; cursor: pointer; }
.lw-select__chevron { position: absolute; top: 50%; right: 12px; width: 16px; height: 16px; transform: translateY(-50%); color: var(--lw-color-on-surface-variant); pointer-events: none; }
.lw-select__field:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-select__field[aria-invalid="true"] { border-color: var(--lw-color-error); }
.lw-select__error { color: var(--lw-color-error); font-size: 12px; }
/* The list. The dark theme lifts a panel with a lighter grey, the light theme with the shadow. */
.lw-option-list__panel {
  position: fixed;
  inset: auto;
  box-sizing: border-box;
  max-width: min(448px, calc(100vw - 16px));
  margin: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: light-dark(var(--lw-color-surface-container-lowest), var(--lw-color-surface-container-high));
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/20px var(--lw-font-sans);
  text-align: start;
  white-space: normal;
  z-index: 40;
}
.lw-option-list__panel[hidden] { display: none; }
.lw-option-list { max-height: min(320px, calc(100vh - 120px)); overflow-y: auto; overscroll-behavior: contain; }
.lw-option-list__section { padding: 4px; }
.lw-option-list__section + .lw-option-list__section { border-top: 1px solid var(--lw-color-outline-variant); }
.lw-option-list__heading { padding: 6px 8px 4px; color: var(--lw-color-on-surface-variant); font-size: 12px; font-weight: 500; line-height: 16px; }
.lw-option-list__option { display: flex; gap: 8px; align-items: flex-start; padding: 6px 8px; border-radius: 8px; cursor: pointer; user-select: none; }
.lw-option-list__option--boxed { gap: 10px; }
.lw-option-list__option--active { background: ${layer('hover')}; }
.lw-option-list__option:active:not([aria-disabled="true"]) { background: ${layer('pressed')}; }
.lw-option-list__option[aria-selected="true"]:not(.lw-option-list__option--boxed) .lw-option-list__label { font-weight: 500; }
.lw-option-list__option[aria-disabled="true"] { cursor: not-allowed; opacity: 0.5; }
.lw-option-list__box { display: grid; flex: none; place-items: center; box-sizing: border-box; width: 16px; height: 16px; margin-top: 2px; border: 1.5px solid var(--lw-color-outline); border-radius: 5px; background: var(--lw-color-surface-container-lowest); }
.lw-option-list__box--on { border-color: var(--lw-color-primary); background: var(--lw-color-primary); color: var(--lw-color-on-primary); }
.lw-option-list__box svg { width: 12px; height: 12px; stroke-width: 3; }
.lw-option-list__icon { display: grid; flex: none; place-items: center; width: 16px; height: 20px; color: var(--lw-color-on-surface-variant); }
.lw-option-list__icon svg { width: 16px; height: 16px; }
.lw-option-list__text { display: grid; flex: 1; min-width: 0; overflow-wrap: anywhere; }
.lw-option-list__note { color: var(--lw-color-on-surface-variant); font-size: 12px; line-height: 16px; }
.lw-option-list__count { flex: none; color: var(--lw-color-on-surface-variant); font-size: 12px; font-variant-numeric: tabular-nums; }
.lw-option-list__check { flex: none; width: 16px; height: 16px; margin-top: 2px; }
@media (forced-colors: active) {
  .lw-option-list__option--active { outline: 2px solid Highlight; outline-offset: -2px; }
}
`,
};
