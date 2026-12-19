// The CSS of the Realtime page: the map card with the figures card over its bottom left corner, the
// bars of each minute, the live mark and the row of the two lists. `CONSOLE_CSS` holds it.
export const REALTIME_CSS = `
.lw-console-live { display: inline-flex; gap: 6px; align-items: center; font-size: 13px; font-weight: 400; color: var(--lw-color-on-surface-variant); }
.lw-console-live-dot { width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: var(--lw-color-success); }
.lw-console-realtime-stage { position: relative; container-type: inline-size; min-width: 0; }
.lw-console-realtime-stage .lw-console-map { min-height: 0; }
.lw-console-realtime-card { position: absolute; left: 12px; bottom: 12px; z-index: 5; display: grid; gap: 12px; width: min(26rem, calc(100% - 24px)); padding: 16px; border: 1px solid var(--lw-color-outline-variant); border-radius: 16px; background: var(--lw-color-surface-container-lowest); box-shadow: 0 4px 12px color-mix(in srgb, var(--lw-color-shadow) 12%, transparent); }
@container (max-width: 639px) { .lw-console-realtime-card { position: static; width: auto; margin-top: 12px; box-shadow: none; } }
.lw-console-realtime-figures { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.lw-console-realtime-figure { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.lw-console-realtime-figure-label { flex: 1; font-size: 11px; font-weight: 500; line-height: 1.25; letter-spacing: .05em; text-transform: uppercase; color: var(--lw-color-on-surface-variant); }
.lw-console-realtime-figure-value { font-size: 40px; font-weight: 300; line-height: 1; font-variant-numeric: tabular-nums; color: var(--lw-console-ink, var(--lw-color-on-surface)); }
.lw-console-minutes { display: grid; grid-template-columns: minmax(0, 1fr) 40px; container-type: inline-size; }
.lw-console-minutes-plot { position: relative; height: 116px; margin-left: 16px; padding-bottom: 20px; box-sizing: border-box; }
.lw-console-minutes-plot svg { display: block; width: 100%; height: 96px; overflow: visible; }
.lw-console-minutes-bar { fill: var(--lw-console-chart-1, var(--lw-color-primary)); }
.lw-console-minutes-bar:hover { fill-opacity: .75; }
.lw-console-minutes-values { position: relative; }
.lw-console-minutes-values .lw-console-chart-tick[data-axis="y"] { left: 6px; width: auto; text-align: left; }
@container (max-width: 359px) { .lw-console-minutes .lw-console-chart-tick[data-minor="true"] { display: none; } }
.lw-console-realtime-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: stretch; }
.lw-console-realtime-row > * { min-width: 0; }
@media (min-width: 600px) { .lw-console-realtime-row { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
`;
