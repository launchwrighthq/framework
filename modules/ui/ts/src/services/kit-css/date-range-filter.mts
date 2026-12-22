// The rules of the date range filter.
import { FEEDBACK, type KitCssPart } from './shared.mts';

const HIDDEN = '{ position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }';

export const DATE_RANGE_FILTER_PART: KitCssPart = {
  name: 'date-range-filter',
  components: ['date-range-filter'],
  contexts: ['popover', 'select', 'calendar'],
  css: `.lw-date-range-filter { display: inline-block; max-width: 100%; color: var(--lw-color-on-surface); font: 14px/20px var(--lw-font-sans); }
.lw-date-range-filter .lw-popover { max-width: 100%; }
.lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded] {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 210px;
  max-width: 100%;
  height: 36px;
  padding: 0 11px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent);
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
  transition: ${FEEDBACK};
}
.lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded]:hover { background: var(--lw-color-surface-container); }
.lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded="true"], .lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded]:focus-visible { outline: none; border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); }
.lw-date-range-filter__trigger svg { flex: none; width: 16px; height: 16px; color: var(--lw-color-on-surface-variant); }
.lw-date-range-filter__name ${HIDDEN}
.lw-date-range-filter__value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-date-range-filter__value--empty, .lw-date-range-filter__zone { color: var(--lw-color-on-surface-variant); }
.lw-date-range-filter__zone { flex: none; font-size: 13px; }
.lw-date-range-filter .lw-popover__panel { padding: 0; }
.lw-date-range-filter__panel { display: grid; grid-template-columns: 160px auto; }
.lw-date-range-filter__presets { display: flex; flex-direction: column; gap: 2px; padding: 11px 7px; border-inline-end: 1px solid var(--lw-color-outline-variant); }
.lw-date-range-filter__preset { box-sizing: border-box; height: 32px; padding: 0 12px; border: 0; border-radius: calc(var(--lw-radius-sm) - 4px); background: none; color: inherit; font: inherit; text-align: start; white-space: nowrap; cursor: pointer; transition: ${FEEDBACK}; }
.lw-date-range-filter__preset--custom { margin-top: 4px; }
.lw-date-range-filter__preset:hover { background: var(--lw-color-surface-container); }
.lw-date-range-filter__preset[aria-pressed="true"] { background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); font-weight: 500; }
.lw-date-range-filter__preset:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-date-range-filter__days { display: grid; gap: 10px; padding: 13px 23px 11px 20px; }
.lw-date-range-filter__ends { display: flex; align-items: center; gap: 10px; color: var(--lw-color-on-surface-variant); }
.lw-date-range-filter__end { box-sizing: border-box; flex: none; width: 126px; height: 36px; padding: 0 11px; border: 1px solid var(--lw-color-outline); border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); font: inherit; }
.lw-date-range-filter__end:focus-visible { outline: none; border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); }
.lw-date-range-filter__end[aria-invalid="true"] { border-color: var(--lw-color-error); }
.lw-date-range-filter__count, .lw-date-range-filter__error { flex: 1 1 0; font-size: 13px; line-height: 18px; text-align: end; }
.lw-date-range-filter__error { color: var(--lw-color-error); }
.lw-date-range-filter__foot { grid-column: 1 / -1; display: flex; align-items: center; gap: 16px; padding: 11px; border-top: 1px solid var(--lw-color-outline-variant); }
.lw-date-range-filter__note { display: flex; align-items: center; gap: 8px; min-width: 0; margin: 0; padding-inline-start: 8px; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-date-range-filter__note svg { flex: none; width: 16px; height: 16px; }
.lw-date-range-filter__actions { display: flex; gap: 8px; margin-inline-start: auto; }
.lw-date-range-filter__sheet { display: grid; gap: 12px; }
.lw-date-range-filter__sheet .lw-select__label ${HIDDEN}
.lw-date-range-filter__sheet .lw-calendar { justify-content: center; }
.lw-date-range-filter__sheet .lw-date-range-filter__note { padding: 0; }
/* The panel with the presets on the left is 744 px wide. A narrower window puts them over the calendar. */
@media (max-width: 775px) {
  .lw-date-range-filter__panel { grid-template-columns: auto; }
  .lw-date-range-filter__presets { flex-flow: row wrap; max-width: 583px; box-sizing: border-box; border-inline-end: 0; border-bottom: 1px solid var(--lw-color-outline-variant); }
  .lw-date-range-filter__preset--custom { margin-top: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded], .lw-date-range-filter__preset { transition: none; }
}
`,
};
