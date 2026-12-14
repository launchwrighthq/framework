// The CSS of the partner pages, on the `--lw-*` variables of the theme. Load it after `CONSOLE_CSS`
// in the partner console, and in the operator console that shows the partner tabs.
export const PARTNERS_CSS = `
.lw-partners-board { display: grid; gap: 16px; }
.lw-partners-board-bar { display: flex; flex-wrap: wrap; align-items: end; justify-content: flex-end; gap: 8px; }
.lw-partners-board-bar > .lw-partners-bot-filter { margin-right: auto; min-width: 180px; }
.lw-partners-board-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
.lw-partners-cell { position: relative; min-width: 0; display: grid; }
.lw-partners-size-1 { grid-column: span 1; }
.lw-partners-size-2 { grid-column: span 2; }
.lw-partners-size-3 { grid-column: span 3; }
.lw-partners-size-4 { grid-column: span 4; }
.lw-partners-resize { position: absolute; right: 4px; bottom: 4px; width: 24px; height: 24px; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-color-on-surface-variant); cursor: nwse-resize; }
.lw-partners-board[data-read-only] .lw-console-widget-menu { display: none; }
.lw-partners-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 16px; }
.lw-partners-tile { display: grid; gap: 4px; align-content: start; min-width: 0; }
.lw-partners-tile-label { color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-partners-tile-value { font-size: 24px; font-weight: 600; white-space: nowrap; }
.lw-partners-tile small, .lw-partners-stack small { color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-partners-stack { display: grid; min-width: 0; }
.lw-partners-mono { font-family: var(--lw-font-mono, ui-monospace, monospace); font-size: 12px; overflow-wrap: anywhere; }
.lw-partners-facts { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0; }
.lw-partners-facts > div { display: contents; }
.lw-partners-facts dt { color: var(--lw-color-on-surface-variant); }
.lw-partners-facts dd { margin: 0; min-width: 0; }
.lw-partners-drawer-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.lw-partners-drawer-list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.lw-partners-drawer-list li > span { display: grid; min-width: 0; }
.lw-partners-address { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; }
.lw-partners-address code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-partners-faces { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.lw-partners-faces li { display: grid; grid-template-columns: 80px minmax(0, 1fr) auto; align-items: center; gap: 8px; }
.lw-partners-link-button { border: 0; padding: 0; background: none; color: var(--lw-color-primary); cursor: pointer; font: inherit; }
.lw-partners-fieldset { display: grid; gap: 8px; border: 0; padding: 0; margin: 0; }
.lw-partners-param { display: grid; grid-template-columns: auto 1fr 1fr auto; align-items: end; gap: 8px; }
.lw-partners-wide-dialog { max-width: 880px; }
@media (max-width: 1023px) {
  .lw-partners-board-grid { grid-template-columns: minmax(0, 1fr); }
  .lw-partners-cell { grid-column: auto; }
  .lw-partners-param { grid-template-columns: minmax(0, 1fr); }
}
`;
