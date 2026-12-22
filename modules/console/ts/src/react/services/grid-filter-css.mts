// The CSS of the grid filters: the trigger of each filter, the panels, the buttons of the apply mode
// and the row of the active filters.
import { PRESS_TRANSITION } from './press-css.mts';
import { SR_ONLY } from './sr-only-css.mts';

/** The four triggers: the kit popover, the kit date range filter, the kit select, and the fold of a narrow screen. */
const TRIGGERS = '.lw-console-filter-trigger.lw-popover__trigger, .lw-console-filter-date .lw-date-range-filter__trigger.lw-popover__trigger, .lw-console-filter-date .lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded], .lw-console-filter-select .lw-select__control > .lw-select__field';
const states = (state: string): string => TRIGGERS.split(', ').map((trigger) => `${trigger}${state}`).join(', ');

export const GRID_FILTER_CSS = `
${TRIGGERS} { box-sizing: border-box; min-width: 0; max-width: 280px; height: 32px; padding: 0 10px 0 12px; border: 1px solid var(--lw-console-input-line); border-radius: var(--lw-radius-sm); background: transparent; box-shadow: none; color: var(--lw-console-ink); font: 500 14px/20px var(--lw-font-sans); transition: ${PRESS_TRANSITION}; }
${states(':hover')} { background: var(--lw-color-surface-container-high); }
${states(':active')} { background: var(--lw-color-surface-container-highest); }
${states('[aria-expanded="true"]')}, ${states(':focus-visible')} { outline: none; border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); }
.lw-console-filter-trigger.lw-popover__trigger { display: inline-flex; gap: 8px; align-items: center; }
.lw-console-filter-trigger > svg { flex: none; color: var(--lw-color-on-surface-variant); }
.lw-console-filter-name[data-set="true"] { color: var(--lw-color-on-surface-variant); font-weight: 400; }
.lw-console-filter-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.lw-console-filter-date { display: inline-flex; }
.lw-console-filter-date .lw-date-range-filter__trigger > svg:first-child { display: none; }
.lw-console-filter-date .lw-date-range-filter__value--empty { color: inherit; }
.lw-console-filter-date .lw-date-range-filter__value:not(.lw-date-range-filter__value--empty)::before { content: var(--lw-console-filter-name); content: var(--lw-console-filter-name) / ""; margin-right: 8px; color: var(--lw-color-on-surface-variant); font-weight: 400; }
.lw-console-filter-select { display: inline-flex; }
.lw-console-filter-select .lw-select { position: relative; }
.lw-console-filter.lw-console-filter-select .lw-select__field { width: auto; min-width: 0; padding-right: 32px; field-sizing: content; }
.lw-console-filter-select .lw-select__chevron { right: 10px; }
.lw-console-filter-select:is([data-look="set"], [data-look="name"]) .lw-select__label { position: absolute; top: 0; left: 13px; z-index: 1; width: auto; height: auto; margin: 0; overflow: visible; clip-path: none; clip: auto; line-height: 32px; pointer-events: none; }
.lw-console-filter-select[data-look="set"] .lw-select__label { color: var(--lw-color-on-surface-variant); font-weight: 400; }
.lw-console-filter-select[data-look="set"] .lw-select__field { padding-left: calc(20px + var(--lw-console-filter-name-width)); }
.lw-console-filter-select[data-look="name"] .lw-select__field { width: calc(46px + var(--lw-console-filter-name-width)); color: transparent; }
.lw-console-filter-panel .lw-popover__panel { min-width: 200px; padding: 0; }
.lw-console-filter-choices { display: grid; max-height: min(320px, 50vh); padding: 6px 0; overflow-y: auto; }
.lw-console-filter-choices .lw-checkbox { display: flex; gap: 10px; min-height: 32px; padding: 0 12px; }
.lw-console-filter-choices .lw-checkbox:hover { background: var(--lw-console-hover); }
.lw-console-filter-choices .lw-checkbox__label { display: flex; flex: 1; gap: 24px; align-items: center; justify-content: space-between; }
.lw-console-filter-count { color: var(--lw-color-on-surface-variant); font-size: 12px; font-variant-numeric: tabular-nums; }
.lw-console-filter-foot { display: flex; gap: 24px; align-items: center; justify-content: space-between; min-height: 40px; padding: 0 12px; border-top: 1px solid var(--lw-color-outline-variant); color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-console-filter-foot .lw-button { height: 28px; padding: 0; font-size: 13px; }
.lw-console-filter-ends { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 20px; width: 236px; padding: 12px; box-sizing: border-box; }
.lw-console-filter-ends .lw-input__label { font-weight: 400; color: var(--lw-color-on-surface-variant); }
.lw-console-filter-ends .lw-input__field { width: 100%; box-sizing: border-box; appearance: textfield; }
.lw-console-filter-ends .lw-input__field::-webkit-inner-spin-button { display: none; }
.lw-console-filter-ends > p { grid-column: 1 / -1; margin: 0; color: var(--lw-color-on-surface-variant); font-size: 13px; line-height: 18px; }
.lw-console-filter-ends > .lw-console-filter-error { color: var(--lw-color-error); }
.lw-console-filter-radios { gap: 0; padding: 6px 0; }
.lw-console-filter-radios .lw-radio-group__legend { ${SR_ONLY} }
.lw-console-filter-radios .lw-radio-group__item { min-height: 32px; padding: 0 12px; align-items: center; }
.lw-console-filter-radios .lw-radio-group__item:hover { background: var(--lw-console-hover); }
.lw-console-filter-apply { display: flex; gap: 8px; align-items: center; }
.lw-console-filter-changed { display: inline-grid; place-items: center; min-width: 18px; height: 18px; margin-left: 4px; padding: 0 4px; box-sizing: border-box; border-radius: var(--lw-radius-full); background: var(--lw-color-on-primary); color: var(--lw-color-primary); font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.lw-console-active-filters { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-height: 40px; padding: 7px 12px; box-sizing: border-box; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-console-active-filter { display: inline-flex; gap: 4px; align-items: center; min-width: 0; max-width: 100%; height: 24px; padding: 0 4px 0 8px; box-sizing: border-box; border-radius: 8px; background: var(--lw-color-surface-container-high); color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-console-active-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-active-value { color: var(--lw-console-ink); font-weight: 500; }
.lw-console-active-remove { position: relative; display: inline-grid; flex: none; place-items: center; width: 16px; height: 16px; padding: 0; border: 0; border-radius: 4px; background: none; color: inherit; cursor: pointer; }
.lw-console-active-remove::after { content: ""; position: absolute; inset: -4px; }
.lw-console-active-remove svg { width: 12px; height: 12px; }
.lw-console-active-remove:hover { background: var(--lw-color-surface-container-highest); color: var(--lw-console-ink); }
.lw-console-active-remove:active { background: var(--lw-color-outline-variant); }
.lw-console-active-clear { height: 24px; margin-left: 4px; padding: 0 4px; border: 0; border-radius: 4px; background: none; color: var(--lw-color-primary); font: 500 13px/20px var(--lw-font-sans); cursor: pointer; }
.lw-console-active-clear:hover { text-decoration: underline; text-underline-offset: 2px; }
.lw-console-active-clear:active { opacity: .7; }
.lw-console-active-remove:focus-visible, .lw-console-active-clear:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-filter-fold-body { justify-items: start; }
.lw-console-filter-fold-body .lw-console-filter-search { width: 100%; }
@media (prefers-reduced-motion: reduce) {
  ${TRIGGERS} { transition: none; }
}
`;
