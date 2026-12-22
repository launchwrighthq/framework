// The CSS of the data grid: the toolbar, the filters, the column menu, the sort and resize
// handles, the progress bar and the pager.
import { SR_ONLY } from './sr-only-css.mts';

const SEARCH_GLYPH =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238a8a8a' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M21 21l-5-5'/%3E%3C/svg%3E\")";

export const GRID_CSS = `
.lw-console-grid { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-card-radius); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-console-card-shadow); }
.lw-console-grid > :first-child { border-top-left-radius: inherit; border-top-right-radius: inherit; }
.lw-console-grid-toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 8px 12px; border-bottom: 1px solid var(--lw-color-outline-variant); background: var(--lw-color-surface-container-low); }
.lw-console-filter { position: relative; min-width: 0; }
.lw-console-filter .lw-input__label, .lw-console-filter .lw-select__label { ${SR_ONLY} }
.lw-console-filter .lw-select__field { min-width: 160px; }
.lw-console-filter-search .lw-input__field { width: 256px; max-width: 100%; padding-left: 34px; background-image: ${SEARCH_GLYPH}; background-repeat: no-repeat; background-position: 11px 50%; background-size: 16px 16px; }
.lw-console-grid-tools { margin-left: auto; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.lw-console-grid-menu { position: relative; }
.lw-console-grid-columns { position: absolute; top: calc(100% + 6px); right: 0; z-index: 40; display: grid; gap: 2px; width: max-content; min-width: 280px; max-height: min(420px, 70vh); overflow: auto; margin: 0; padding: 6px; list-style: none; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-shadow-3); }
.lw-console-grid-columns li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto 76px; gap: 4px; align-items: center; padding: 2px 4px; border-radius: calc(var(--lw-radius-sm) - 2px); }
.lw-console-grid-columns li:hover { background: var(--lw-console-hover); }
.lw-console-grid-columns li:last-child:has(> .lw-button:only-child) { grid-template-columns: minmax(0, 1fr); border-top: 1px solid var(--lw-color-outline-variant); border-radius: 0; margin-top: 4px; padding-top: 6px; }
.lw-console-grid-columns .lw-button--sm { height: 28px; padding: 0 8px; }
.lw-console-grid-width .lw-input__label { ${SR_ONLY} }
.lw-console-grid-width .lw-input__field { width: 76px; height: 28px; padding: 0 8px; }
.lw-console-grid-error { margin: 12px 16px 0; }
.lw-console-scroll { position: relative; overflow-x: auto; scrollbar-width: thin; scrollbar-color: var(--lw-color-outline-variant) transparent; }
.lw-console-scroll::-webkit-scrollbar { height: 8px; }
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
.lw-console-grid-bulk { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 13px; }
.lw-console-page-size { display: inline-flex; gap: 8px; align-items: center; margin-left: auto; }
.lw-console-page-size + .lw-console-pager-steps { margin-left: 0; }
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
.lw-console-grid-progress { top: calc(var(--lw-console-row) - 2px); }
.lw-console-sort { display: inline-flex; gap: 4px; align-items: center; }
.lw-console-sort-icon { display: inline-grid; color: var(--lw-color-outline); }
.lw-console-sort-icon[data-sorted] { color: var(--lw-console-ink); }
.lw-console-resize::after { content: ""; position: absolute; top: 50%; right: 2px; width: 1px; height: 16px; transform: translateY(-50%); background: var(--lw-color-outline-variant); }
.lw-console-table th:last-child .lw-console-resize::after { display: none; }
`;
