// The CSS of the cells: a clipped text, two lines, an id with its copy button, a person, a device and
// a pill. The copy button beside an id shows its icon only; its label stays the accessible name.
export const CELL_CSS = `
.lw-tooltip.lw-console-cut { display: flex; min-width: 0; max-width: 100%; vertical-align: middle; }
.lw-console-table td.lw-console-cell-end > .lw-console-cut { justify-content: flex-end; }
.lw-console-cut-text { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-cut .lw-tooltip__bubble { left: 0; transform: none; width: max-content; max-width: min(480px, 80vw); white-space: normal; overflow-wrap: anywhere; }
.lw-console-table tbody tr:nth-child(-n+2) .lw-console-cut .lw-tooltip__bubble { top: calc(100% + 6px); bottom: auto; }
.lw-console-lines { display: flex; flex-direction: column; min-width: 0; max-width: 100%; line-height: 1.35; }
.lw-console-lines > .lw-console-cut + .lw-console-cut { font-size: 12px; color: var(--lw-color-on-surface-variant); }
.lw-console-cell-blank { color: var(--lw-color-on-surface-variant); }
.lw-console-cell-id, .lw-console-cell-json { font-family: var(--lw-font-mono); font-size: 12px; }
.lw-console-cell-copy { display: inline-flex; gap: 8px; align-items: center; }
.lw-console-chip-remove { display: inline-grid; place-items: center; width: 16px; height: 16px; margin: 0 -4px 0 2px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: inherit; font: 14px/1 var(--lw-font-sans); opacity: .7; cursor: pointer; }
.lw-console-chip-remove:hover { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }
.lw-console-chip-remove:active { opacity: 1; background: color-mix(in srgb, currentColor 24%, transparent); }
.lw-console-chip-remove:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-person { display: inline-flex; gap: 10px; align-items: center; min-width: 0; max-width: 100%; }
.lw-console-person-avatar { flex: none; width: 28px; height: 28px; background: var(--lw-color-surface-container); color: var(--lw-console-ink); font-size: 11px; font-weight: 600; }
.lw-console-person .lw-console-lines > .lw-console-cut:first-child { font-weight: 500; }
.lw-console-time-cell { display: inline-flex; white-space: nowrap; font-variant-numeric: tabular-nums; }
.lw-console-pill { height: 22px; padding: 0 9px; font-weight: 500; }
.lw-console-pill[data-tone="primary"] { background: var(--lw-color-primary); color: var(--lw-color-on-primary); }
.lw-console-pill[data-tone="warning"] { background: var(--lw-color-warning); color: var(--lw-color-on-warning); }
.lw-console-pill[data-tone="error"] { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-console-pill[data-tone="success"] { background: var(--lw-color-success-container); color: var(--lw-color-on-success-container); }
.lw-console-pill[data-tone="info"] { background: var(--lw-color-info-container); color: var(--lw-color-on-info-container); }
.lw-console-pill[data-tone="neutral"] { background: var(--lw-color-surface-container-high); color: var(--lw-console-ink); }
.lw-console-device { display: inline-flex; gap: 10px; align-items: center; min-width: 0; max-width: 100%; }
.lw-console-device-icon { display: inline-grid; flex: none; place-items: center; width: 32px; height: 32px; border-radius: 10px; background: var(--lw-color-surface-container); color: var(--lw-color-on-surface-variant); }
.lw-console-person-link { display: inline-flex; min-width: 0; max-width: 100%; color: inherit; text-decoration: none; }
.lw-console-person-link:hover .lw-console-lines > .lw-console-cut:first-child { text-decoration: underline; }
.lw-console-person-link:focus-visible { outline: none; border-radius: 8px; box-shadow: var(--lw-focus-ring); }
.lw-console-cell-copy { max-width: 100%; min-width: 0; }
.lw-console-cell-copy .lw-copy-button { flex: none; width: 32px; padding: 0; gap: 0; font-size: 0; }
`;
