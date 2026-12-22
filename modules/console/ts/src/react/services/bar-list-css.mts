// The CSS of `BarList` and of the HTML axis values of a hand-drawn chart. `CONSOLE_CSS` holds it; it
// reads the `--lw-*` variables of the theme CSS like the rest of the console.
export const BAR_LIST_CSS = `
.lw-console-bar-list, .lw-console-bar-list ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
.lw-console-bar-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; column-gap: 16px; row-gap: 6px; align-items: center; }
.lw-console-bar-label { display: inline-flex; gap: 8px; align-items: center; min-width: 0; font-weight: 500; }
.lw-console-bar-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-bar-detail { flex: none; display: inline-flex; align-items: center; }
.lw-console-bar-skeleton { width: 80px; }
.lw-console-bar-value { color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lw-console-bar-trailing { white-space: nowrap; }
.lw-console-bar-row:not(:has(.lw-console-bar-trailing)) .lw-console-bar-value { grid-column: 2 / 4; justify-self: end; }
.lw-console-bar-track { grid-column: 1 / -1; display: block; height: 6px; border-radius: var(--lw-radius-full); background: var(--lw-console-bar-track, color-mix(in srgb, var(--lw-color-primary) 14%, transparent)); overflow: hidden; }
.lw-console-bar-fill { display: block; height: 100%; border-radius: inherit; background: var(--lw-console-bar-fill, var(--lw-color-primary)); }
.lw-console-bar-row[data-tone="others"] .lw-console-bar-track { background: color-mix(in srgb, var(--lw-color-on-surface) 8%, transparent); }
.lw-console-bar-row[data-tone="others"] .lw-console-bar-fill { background: var(--lw-color-on-surface-variant); }
.lw-console-bar-others { all: unset; display: inline-flex; gap: 8px; align-items: center; cursor: pointer; font-weight: 500; min-width: 0; }
.lw-console-bar-others:focus-visible { box-shadow: var(--lw-focus-ring); border-radius: var(--lw-radius-sm); }
.lw-console-bar-count { display: inline-grid; place-items: center; min-width: 24px; height: 20px; padding: 0 6px; border-radius: var(--lw-radius-full); background: var(--lw-color-surface-container-high); font-size: 12px; font-variant-numeric: tabular-nums; }
.lw-console-bar-rest > ul { padding-top: 0; }
.lw-console-bar-empty { margin: 0; color: var(--lw-color-on-surface-variant); }
span.lw-console-chart-tick { position: absolute; font-size: 11px; line-height: 1; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; white-space: nowrap; pointer-events: none; }
span.lw-console-chart-tick[data-axis="y"] { left: 0; width: 40px; text-align: right; transform: translateY(50%); }
span.lw-console-chart-tick[data-axis="x"] { bottom: 0; transform: translateX(-50%); }
.lw-console-chart-grid { stroke: var(--lw-console-line); stroke-width: 1; stroke-dasharray: 3 3; }
`;
