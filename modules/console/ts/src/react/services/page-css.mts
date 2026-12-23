// The CSS that every console page can use with a class name alone: the console tokens on the kit
// controls, the tables, the plain form, the action row, the term lists and the small lists.
import { SR_ONLY } from './sr-only-css.mts';

// The console tokens on the kit controls. They sit in the kit layer: `:not(x)` adds the weight of one
// element, so a token wins over the base rule of a control in any load order, and a state rule of
// the kit, such as the border of an invalid field, still wins over the token.
export const PAGE_KIT_CSS = `
:where(.lw-console) .lw-button:not(x) { border-radius: var(--lw-console-radius); font-weight: 500; }
:where(.lw-console) :is(.lw-input__field, .lw-input__control--framed, .lw-number-field__box, .lw-select__field, .lw-textarea__field):not(x) { border-radius: var(--lw-console-radius); border-color: var(--lw-console-input-line); }
:where(.lw-console) :is(.lw-card, .lw-stat-card):not(x) { padding: 20px; border-radius: var(--lw-console-card-radius); box-shadow: var(--lw-console-card-shadow); }
`;

export const PAGE_CSS = `
.lw-console-page a:not([class]) { color: var(--lw-color-primary); text-decoration: none; }
.lw-console-page a:not([class]):hover { text-decoration: underline; }
.lw-console-page h2:not([class]) { margin: 8px 0 0; font-size: 18px; font-weight: 600; }
.lw-console-page p:not([class]) { margin: 0; }
.lw-console-page dl:not([class]) { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 24px; margin: 0; }
.lw-console-page dl:not([class]) dt { color: var(--lw-color-on-surface-variant); }
.lw-console-page dl:not([class]) dd { margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.lw-console-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; align-items: center; }
.lw-console-table, .lw-console-page table:not([class]) { width: 100%; border-collapse: separate; border-spacing: 0; font-variant-numeric: tabular-nums; }
.lw-console-table th, .lw-console-table td, .lw-console-page table:not([class]) th, .lw-console-page table:not([class]) td { text-align: left; padding: 10px 16px; border-bottom: 1px solid var(--lw-console-line); vertical-align: middle; }
.lw-console-table td, .lw-console-page table:not([class]) td { height: var(--lw-console-row); }
.lw-console-table th, .lw-console-page table:not([class]) th { height: var(--lw-console-row); padding-top: 0; padding-bottom: 0; font-size: 12px; font-weight: 600; color: var(--lw-console-head-text); background: transparent; border-bottom-color: var(--lw-color-outline-variant); white-space: nowrap; }
.lw-console-table tbody tr:last-child td, .lw-console-page table:not([class]) tbody tr:last-child td { border-bottom: 0; }
.lw-console-table tbody tr:hover td, .lw-console-page table:not([class]) tbody tr:hover td { background: var(--lw-console-hover); }
.lw-console-page > .lw-console-table, .lw-console-page > section > .lw-console-table, .lw-console-page table:not([class]) { overflow: hidden; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); }
.lw-console-table th { position: relative; }
.lw-console-table td { overflow: hidden; text-overflow: ellipsis; }
.lw-console-table .lw-console-row-actions { padding: 0 8px; text-align: right; overflow: visible; }
.lw-console-sr-only { ${SR_ONLY} }
.lw-console-cell-end, .lw-console-num { text-align: right; font-variant-numeric: tabular-nums; }
.lw-console-table th.lw-console-cell-end, .lw-console-page th.lw-console-num { text-align: right; }
.lw-console-empty { padding: 32px 16px; text-align: center; color: var(--lw-color-on-surface-variant); }
.lw-console-grid-error, .lw-console-form-error { color: var(--lw-color-error); }
.lw-console-form { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); gap: 16px; align-items: start; max-width: 640px; }
.lw-console-form > .lw-checkbox, .lw-console-form > .lw-toggle { align-self: end; min-height: 36px; }
.lw-card .lw-console-form, .lw-dialog .lw-console-form, .lw-sheet .lw-console-form { max-width: none; }
.lw-console-form > .lw-console-textarea, .lw-console-form > .lw-textarea, .lw-console-form > fieldset, .lw-console-form > .lw-alert, .lw-console-form > .lw-console-actions, .lw-console-form > .lw-console-form-error, .lw-console-form > .lw-toggle, .lw-console-form > .lw-checkbox, .lw-console-form > .lw-radio-group, .lw-console-form > p, .lw-console-form > .lw-console-leaves { grid-column: 1 / -1; }
.lw-console-textarea { display: grid; gap: 4px; font-weight: 500; }
.lw-console-textarea textarea, .lw-console-page textarea:not([class]) { box-sizing: border-box; width: 100%; min-height: 120px; padding: 8px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); font: 400 13px/1.5 var(--lw-font-mono); resize: vertical; }
.lw-console-textarea textarea:focus-visible, .lw-console-page textarea:not([class]):focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-table td .lw-badge + .lw-badge { margin-left: 6px; }
.lw-console-role-list { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; margin: 0; padding: 0; }
.lw-console-role-list li { display: inline-flex; gap: 6px; align-items: center; }
.lw-console-stack { display: grid; gap: 12px; }
.lw-console-json { margin: 0; font-family: var(--lw-font-mono); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--lw-color-surface-container-low); padding: 12px; border-radius: var(--lw-radius-sm); }
.lw-console-stat { margin: 0; font-size: 32px; font-weight: 700; letter-spacing: -.01em; line-height: 1.2; font-variant-numeric: tabular-nums; }
@media (max-width: 1024px) {
  .lw-console-page table:not(.lw-console-scroll > table) { display: block; position: relative; overflow-x: auto; }
  .lw-console-page th, .lw-console-page td { white-space: nowrap; }
}
.lw-console-field { display: grid; gap: 6px; min-width: 0; }
.lw-console-field-head { display: flex; gap: 6px; align-items: center; font-weight: 500; }
.lw-console-field :is(.lw-input__field, .lw-textarea__field) { width: 100%; box-sizing: border-box; }
.lw-console-field-foot { display: flex; gap: 12px; align-items: baseline; justify-content: space-between; font-size: 12px; color: var(--lw-color-on-surface-variant); }
.lw-console-field-hint, .lw-console-field-error { margin: 0; }
.lw-console-field-error { color: var(--lw-color-error); }
.lw-console-field-count { margin-left: auto; font-variant-numeric: tabular-nums; white-space: nowrap; }
.lw-console-field-count[data-over="true"] { color: var(--lw-color-error); }
.lw-console-form > [data-wide="true"] { grid-column: 1 / -1; }
.lw-console-overlay-form { max-width: none; }
.lw-console-sheet-step:not(:first-child) { margin-top: 16px; }
.lw-console-overlay-actions { padding-top: 8px; }
.lw-console-card-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: stretch; }
.lw-console-chart-card, .lw-console-map-card { box-sizing: border-box; min-width: 0; height: 100%; }
.lw-console-map-card .lw-console-map { flex: 1; }
.lw-console-facts, .lw-console-dns-record { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 10px 24px; align-items: center; margin: 0; }
.lw-console-facts dt, .lw-console-dns-record dt { color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-console-facts dd, .lw-console-dns-record dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.lw-console-dns-record code { font: 13px/1.4 var(--lw-font-mono); overflow-wrap: anywhere; }
.lw-console-pills { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; min-width: 0; }
.lw-console-recent, .lw-console-checklist { display: grid; margin: 0; padding: 0; list-style: none; }
.lw-console-recent li { display: flex; gap: 8px; align-items: center; min-width: 0; padding: 10px 0; border-bottom: 1px solid var(--lw-console-line); }
.lw-console-recent li:last-child { border-bottom: 0; }
.lw-console-recent code { overflow: hidden; font: 12px/1.4 var(--lw-font-mono); text-overflow: ellipsis; white-space: nowrap; }
.lw-console-recent li > :last-child { margin-left: auto; color: var(--lw-color-on-surface-variant); font-size: 12px; white-space: nowrap; }
.lw-console-checklist { gap: 8px; }
.lw-console-checklist li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.lw-console-form-dialog { width: min(480px, 100%); border-radius: var(--lw-console-card-radius); }
.lw-console-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
@media (min-width: 1025px) {
  .lw-console-card-row[data-columns="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
