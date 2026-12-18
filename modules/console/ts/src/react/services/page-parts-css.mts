// The CSS of the small parts that the console pages draw: the card row, the page empty state, the
// term lists, the device cell, the pill row, the role leaves, the recent list, the checklist and
// the form dialog. Cards keep the 20 px radius and the card shadow of the page kit. The copy button
// beside an id shows its icon only; its label stays the accessible name.
export const PAGE_PARTS_CSS = `
.lw-console-card-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: stretch; }
.lw-console-chart-card, .lw-console-map-card { box-sizing: border-box; min-width: 0; height: 100%; }
.lw-console-map-card .lw-console-map { flex: 1; }
.lw-console-page-empty .lw-empty-state__title { display: grid; justify-items: center; gap: 12px; }
.lw-console-page-empty-icon { display: inline-grid; place-items: center; width: 56px; height: 56px; border-radius: 50%; background: var(--lw-color-surface-container); color: var(--lw-color-on-surface-variant); }
.lw-console-page-empty-title { color: var(--lw-console-ink); font-size: 16px; font-weight: 500; }
.lw-console-facts, .lw-console-dns-record { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 10px 24px; align-items: center; margin: 0; }
.lw-console-facts dt, .lw-console-dns-record dt { color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-console-facts dd, .lw-console-dns-record dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.lw-console-dns-record code { font: 13px/1.4 var(--lw-font-mono); overflow-wrap: anywhere; }
.lw-console-device { display: inline-flex; gap: 10px; align-items: center; min-width: 0; max-width: 100%; }
.lw-console-device-icon { display: inline-grid; flex: none; place-items: center; width: 32px; height: 32px; border-radius: 10px; background: var(--lw-color-surface-container); color: var(--lw-color-on-surface-variant); }
.lw-console-pills { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; min-width: 0; }
.lw-console-leaf-areas { display: grid; gap: 20px; }
.lw-console-leaf-area { display: grid; gap: 8px; }
.lw-console-leaf-area h3 { margin: 0; color: var(--lw-color-on-surface-variant); font-size: 12px; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; }
.lw-console-recent, .lw-console-checklist { display: grid; margin: 0; padding: 0; list-style: none; }
.lw-console-recent li { display: flex; gap: 8px; align-items: center; min-width: 0; padding: 10px 0; border-bottom: 1px solid var(--lw-console-line); }
.lw-console-recent li:last-child { border-bottom: 0; }
.lw-console-recent code { overflow: hidden; font: 12px/1.4 var(--lw-font-mono); text-overflow: ellipsis; white-space: nowrap; }
.lw-console-recent li > :last-child { margin-left: auto; color: var(--lw-color-on-surface-variant); font-size: 12px; white-space: nowrap; }
.lw-console-checklist { gap: 8px; }
.lw-console-checklist li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.lw-console-person-link { display: inline-flex; min-width: 0; max-width: 100%; color: inherit; text-decoration: none; }
.lw-console-person-link:hover .lw-console-lines > .lw-console-cut:first-child { text-decoration: underline; }
.lw-console-person-link:focus-visible { outline: none; border-radius: 8px; box-shadow: var(--lw-focus-ring); }
.lw-console-cell-copy { max-width: 100%; min-width: 0; }
.lw-console-cell-copy .lw-copy-button { flex: none; width: 32px; padding: 0; gap: 0; font-size: 0; }
.lw-console-form-dialog { width: min(480px, 100%); border-radius: var(--lw-console-card-radius); }
.lw-console-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
@media (min-width: 1025px) {
  .lw-console-card-row[data-columns="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
