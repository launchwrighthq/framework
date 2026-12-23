// The CSS of the data grid: the toolbar, the column menu, the sticky header and the totals, the
// sort and resize handles, the progress bar and the pager. `grid-filter-css.mts` holds the filters.
import { SR_ONLY } from './sr-only-css.mts';

const SEARCH_GLYPH =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238a8a8a' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M21 21l-5-5'/%3E%3C/svg%3E\")";

export const GRID_CSS = `
.lw-console-grid { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-card-radius); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-console-card-shadow); }
.lw-console-grid > :first-child { border-top-left-radius: inherit; border-top-right-radius: inherit; }
.lw-console-grid-toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 8px 12px; border-bottom: 1px solid var(--lw-color-outline-variant); background: var(--lw-color-surface-container-low); }
.lw-console-filter { position: relative; min-width: 0; }
.lw-console-filter-search .lw-input__label, .lw-console-filter .lw-select__label { ${SR_ONLY} }
.lw-console-filter-search .lw-input__field { width: 256px; max-width: 100%; padding-left: 34px; background-image: ${SEARCH_GLYPH}; background-repeat: no-repeat; background-position: 11px 50%; background-size: 16px 16px; }
.lw-console-grid-tools { margin-left: auto; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.lw-console-grid-menu { position: relative; }
.lw-console-grid-menu-trigger.lw-popover__trigger { display: inline-flex; gap: 8px; align-items: center; background: var(--lw-color-surface-container-lowest); }
.lw-console-grid-menu-trigger.lw-popover__trigger:hover { background: var(--lw-color-surface-container); }
.lw-console-grid-menu-trigger.lw-popover__trigger:active { background: var(--lw-color-surface-container-high); }
.lw-console-grid-menu > .lw-popover__panel { width: 300px; padding: 0; overflow: visible; }
.lw-console-grid-columns { display: grid; }
.lw-console-grid-columns > ul { max-height: min(420px, 60vh); margin: 0; padding: 7px; overflow: auto; list-style: none; }
.lw-console-grid-columns > ul[data-dragging="true"] { cursor: grabbing; user-select: none; }
.lw-console-grid-columns li { height: 32px; border-radius: calc(var(--lw-radius-sm) - 2px); }
.lw-console-grid-column { display: grid; grid-template-columns: 20px 20px minmax(0, 1fr) 60px; gap: 6px; align-items: center; height: 32px; padding: 0 4px; box-sizing: border-box; border-radius: inherit; }
.lw-console-grid-columns li:hover > .lw-console-grid-column { background: var(--lw-console-hover); }
.lw-console-grid-columns li[data-held="true"] { outline: 1px dashed var(--lw-color-primary); outline-offset: -1px; }
.lw-console-grid-columns li[data-held="true"] > .lw-console-grid-column { position: relative; z-index: 1; transform: translate(4px, var(--lw-console-held)); border: 1px solid var(--lw-color-primary); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-shadow-2); }
.lw-console-grid-place { color: var(--lw-color-on-surface-variant); font-size: 12px; text-align: right; font-variant-numeric: tabular-nums; }
.lw-console-grid-grip { display: inline-grid; place-items: center; width: 20px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--lw-color-on-surface-variant); cursor: grab; touch-action: none; }
.lw-console-grid-grip svg { width: 14px; height: 14px; }
.lw-console-grid-grip:hover { background: var(--lw-color-surface-container-high); color: var(--lw-console-ink); }
.lw-console-grid-grip:active { cursor: grabbing; }
.lw-console-grid-grip:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-grid-column .lw-checkbox { min-width: 0; }
.lw-console-grid-column .lw-checkbox__label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-grid-width .lw-input__label { ${SR_ONLY} }
.lw-console-grid-toolbar .lw-console-grid-width .lw-input__field { width: 60px; height: 26px; padding: 0 8px; font-size: 12px; text-align: right; appearance: textfield; }
.lw-console-grid-width .lw-input__field::-webkit-inner-spin-button { display: none; }
.lw-console-grid-restore.lw-button { justify-content: flex-start; height: 42px; padding: 0 14px; border-top: 1px solid var(--lw-color-outline-variant); border-radius: 0 0 var(--lw-radius-sm) var(--lw-radius-sm); }
.lw-console-grid-body { position: relative; display: flex; flex-direction: column; min-width: 0; }
.lw-console-grid-body:first-child > .lw-console-scroll { border-top-left-radius: inherit; border-top-right-radius: inherit; }
.lw-console-grid-body:last-child { border-bottom-left-radius: inherit; border-bottom-right-radius: inherit; }
.lw-console-grid-body:last-child > .lw-console-scroll:last-child { border-bottom-left-radius: inherit; border-bottom-right-radius: inherit; }
.lw-console-grid[data-density="compact"] { --lw-console-row: 32px; }
.lw-console-grid[data-density="compact"] .lw-console-table td { padding-top: 0; padding-bottom: 0; font-size: 13px; }
.lw-console-grid[data-fill="true"] > .lw-console-grid-body { flex: 1 1 auto; min-height: 0; }
.lw-console-grid[data-fill="true"] > :not(.lw-console-grid-body) { flex: none; }
.lw-console-grid[data-fill="true"] .lw-console-scroll { flex: 1 1 auto; min-height: 0; }
.lw-console-grid[data-fill="true"] .lw-console-scroll:has(+ .lw-console-empty) { flex: none; }
.lw-console-page:has(> .lw-console-grid[data-fill="true"]:last-child) { padding-bottom: 24px; }
.lw-console-grid .lw-console-table thead th { position: sticky; top: 0; z-index: 3; background: var(--lw-color-surface-container-low); }
.lw-console-grid .lw-console-table .lw-console-total > :is(th, td) { height: 44px; padding: 0 16px; border-bottom: 1px solid var(--lw-color-outline-variant); background: var(--lw-color-surface-container); color: var(--lw-console-ink); font-size: 14px; font-weight: 600; text-align: left; white-space: nowrap; overflow: visible; }
.lw-console-grid .lw-console-table .lw-console-total > .lw-console-cell-end { text-align: right; }
.lw-console-grid .lw-console-table .lw-console-total > th[data-inset="true"] { padding-left: 60px; }
.lw-console-grid thead .lw-console-total > :is(th, td) { position: sticky; top: var(--lw-console-row); z-index: 2; }
.lw-console-grid tfoot .lw-console-total > :is(th, td) { position: sticky; bottom: 0; z-index: 2; border-top: 1px solid var(--lw-color-outline); border-bottom: 0; }
.lw-console-grid[data-density="compact"] .lw-console-table .lw-console-total > :is(th, td) { font-size: 13px; }
.lw-console-scroll[data-scrolled="true"] thead tr:last-child > :is(th, td) { box-shadow: 0 2px 4px color-mix(in srgb, var(--lw-color-shadow) 24%, transparent); clip-path: inset(0 0 -8px 0); }
.lw-console-grid .lw-console-table tbody tr[data-open="true"] > td { background: color-mix(in srgb, var(--lw-color-primary) 8%, transparent); }
.lw-console-grid .lw-console-table tbody tr[data-open="true"]:hover > td { background: color-mix(in srgb, var(--lw-color-primary) 12%, transparent); }
.lw-console-grid .lw-console-table tbody tr[data-open="true"] > td:first-child { box-shadow: inset 3px 0 0 var(--lw-color-primary); }
.lw-console-th-hint { margin-left: 4px; vertical-align: middle; }
.lw-console-grid[data-density="compact"] .lw-console-row-actions .lw-menu__trigger { height: 24px; }
.lw-console-sort:has([data-sorted]) { color: var(--lw-console-ink); }
.lw-console-grid-error { margin: 12px 16px 0; }
.lw-console-scroll { position: relative; overflow-x: auto; scrollbar-width: thin; scrollbar-color: var(--lw-color-outline-variant) transparent; }
.lw-console-scroll::-webkit-scrollbar { width: 8px; height: 8px; }
.lw-console-scroll::-webkit-scrollbar-thumb { background: var(--lw-color-outline-variant); border-radius: 4px; }
.lw-console-th-label { display: inline-block; white-space: nowrap; }
.lw-console-grid .lw-console-table td { white-space: nowrap; }
.lw-console-grid .lw-console-table td:has(> .lw-console-cut), .lw-console-grid .lw-console-table td:has(> .lw-console-lines) { overflow: visible; }
.lw-console-grid .lw-console-table td:not(.lw-console-row-actions) > :is(div, p) { overflow: hidden; text-overflow: ellipsis; }
.lw-console-table tbody[data-stale="true"] { opacity: .6; transition: opacity .15s ease; }
.lw-console-grid-progress { position: absolute; top: 38px; left: 0; right: 0; z-index: 2; height: 2px; overflow: hidden; background: color-mix(in srgb, var(--lw-color-primary) 20%, transparent); }
.lw-console-grid-progress::after { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 30%; background: var(--lw-color-primary); animation: lw-console-progress 1.1s ease-in-out infinite; }
@keyframes lw-console-progress { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
.lw-console-table .lw-console-select { padding: 0 12px; }
.lw-console-select > .lw-checkbox__box { margin: 0; vertical-align: middle; }
.lw-console-grid-bulk { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 13px; }
.lw-console-page-size { display: inline-flex; gap: 8px; align-items: center; margin-left: auto; }
.lw-console-page-size ~ .lw-console-pager-steps { margin-left: 0; }
.lw-console-page-size .lw-select__label { font-size: 13px; font-weight: 400; color: var(--lw-color-on-surface-variant); white-space: nowrap; }
.lw-console-page-size .lw-select__field { height: 32px; min-width: 76px; font-size: 13px; }
.lw-console-filter-fold-trigger { display: inline-flex; gap: 6px; align-items: center; }
.lw-console-filter-dot { width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: var(--lw-color-primary); }
.lw-console-filter-fold-body { display: grid; gap: 12px; min-width: min(280px, 80vw); }
.lw-console-filter-fold-body .lw-console-filter-search .lw-input__field { width: 100%; }
.lw-console-table td[data-kind="date"], .lw-console-table td[data-kind="datetime"], .lw-console-table td[data-kind="relative"], .lw-console-table td[data-kind="id"], .lw-console-table td[data-kind="number"], .lw-console-table td[data-kind="money"], .lw-console-table td[data-kind="percent"], .lw-console-table td[data-kind="status"] { white-space: nowrap; }
.lw-console-resize { position: absolute; top: 0; right: 0; bottom: 0; width: 6px; cursor: col-resize; touch-action: none; }
.lw-console-resize:hover { background: var(--lw-color-outline-variant); }
.lw-console-sort { all: unset; cursor: pointer; }
.lw-console-sort:hover { color: var(--lw-color-on-surface); }
.lw-console-sort:focus-visible { outline: none; border-radius: 4px; box-shadow: var(--lw-focus-ring); }
.lw-console-row-link { cursor: pointer; }
.lw-console-pager { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; justify-content: space-between; min-height: 52px; padding: 8px 16px; border-top: 1px solid var(--lw-color-outline-variant); font-size: 13px; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-console-pager-steps { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-left: auto; }
.lw-console-pager-step { padding: 0 8px; }
.lw-console-pager-step:not(:has(span)) { width: 32px; padding: 0; }
.lw-console-pager-text { padding: 0 8px; color: var(--lw-color-on-surface); }
.lw-console-pager .lw-pager__item { height: 32px; }
@media (max-width: 1024px) {
  .lw-console-grid-toolbar { padding: 12px; }
  .lw-console-filter, .lw-console-filter-search .lw-input__field { flex: 1 1 160px; width: 100%; }
  .lw-console-pager { padding: 8px 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .lw-console-grid-progress::after { width: 100%; animation: none; }
  .lw-console-table tbody[data-stale="true"] { transition: none; }
}
.lw-console-grid-toolbar :is(.lw-button, .lw-input__field, .lw-select__field, .lw-toggle-group__item) { height: 32px; }
.lw-console-grid-toolbar .lw-console-chips { order: -1; }
.lw-console-grid-progress { top: calc(var(--lw-console-row) - 2px); z-index: 4; }
.lw-console-sort { display: inline-flex; gap: 4px; align-items: center; }
.lw-console-sort-icon { display: inline-grid; color: var(--lw-color-outline); }
.lw-console-sort-icon[data-sorted] { color: var(--lw-console-ink); }
.lw-console-resize::after { content: ""; position: absolute; top: 50%; right: 2px; width: 1px; height: 16px; transform: translateY(-50%); background: var(--lw-color-outline-variant); }
.lw-console-table th:last-child .lw-console-resize::after { display: none; }
`;
