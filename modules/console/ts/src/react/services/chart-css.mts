// The CSS of the console charts and figures: the chart frame, the legend, the compare badge, the
// stat strip, the range select, the funnel and the counter group.
const SR_ONLY = 'position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;';
const SHADOW_XS = '0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent)';

export const CHART_CSS = `
.lw-console { --lw-console-chart-1: var(--lw-color-primary); --lw-console-chart-2: var(--lw-color-tertiary); --lw-console-chart-3: var(--lw-color-secondary); --lw-console-chart-4: var(--lw-color-error); --lw-console-chart-5: var(--lw-color-outline); --lw-console-chart-6: var(--lw-color-on-surface-variant); }
.lw-console-chart { margin: 0; display: flex; flex-direction: column; gap: 8px; }
.lw-console-chart-plot { position: relative; padding: 16px 0 20px 48px; }
.lw-console-chart-plot svg { width: 100%; height: 100%; overflow: visible; }
.lw-console-chart-axis { position: absolute; font-size: 11px; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-console-chart-top { top: 8px; left: 0; }
.lw-console-chart-bottom { bottom: 16px; left: 0; }
.lw-console-chart-first { bottom: 0; left: 48px; }
.lw-console-chart-last { bottom: 0; right: 0; }
.lw-console-chart-note { display: grid; place-items: center; height: 100%; color: var(--lw-color-on-surface-variant); }
.lw-console-legend { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; margin: 0; padding: 0; font-size: 12px; }
.lw-console-legend button, .lw-console-legend span { display: inline-flex; gap: 6px; align-items: center; }
.lw-console-legend button { all: unset; display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
.lw-console-legend button[aria-pressed="false"] { opacity: .45; text-decoration: line-through; }
.lw-console-legend button:focus-visible { box-shadow: var(--lw-focus-ring); }
.lw-console-swatch { width: 10px; height: 10px; border-radius: 2px; }
.lw-console-compare { display: inline-flex; gap: 2px; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.lw-console-compare[data-good="true"] { color: var(--lw-color-success); }
.lw-console-compare[data-good="false"] { color: var(--lw-color-danger); }
.lw-console-stat-strip { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.lw-console-counters .lw-console-stat-strip { gap: 0; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); overflow: hidden; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); box-shadow: ${SHADOW_XS}; }
.lw-console-counters .lw-stat-card { margin: -1px 0 0 -1px; padding: 14px 20px; border: 0; border-top: 1px solid var(--lw-color-outline-variant); border-left: 1px solid var(--lw-color-outline-variant); border-radius: 0; box-shadow: none; row-gap: 4px; }
.lw-console-counters .lw-stat-card__label { font-size: 12px; }
.lw-console-counters .lw-stat-card__value { font-size: 20px; font-weight: 600; }
.lw-console-range { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
.lw-console-range[data-variant="ghost"] { gap: 4px; align-items: center; }
.lw-console-range-field { position: relative; display: inline-flex; align-items: center; }
.lw-console-range-field > .lw-console-icon { position: absolute; left: 10px; z-index: 1; color: var(--lw-color-on-surface-variant); pointer-events: none; }
.lw-console-range[data-variant="ghost"] .lw-select__label { ${SR_ONLY} }
.lw-console-range[data-variant="ghost"] .lw-select__field { height: 32px; padding-left: 32px; border-color: transparent; background-color: transparent; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-console-range[data-variant="ghost"] .lw-select__field:hover { background-color: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-chart[data-kind="funnel"] .lw-console-chart-plot { padding: 0; }
.lw-console-funnel-steps { display: grid; gap: 4px; list-style: none; margin: 0; padding: 0; font-size: 12px; }
.lw-console-funnel-steps li { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lw-console-funnel-label { color: var(--lw-color-on-surface-variant); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-funnel-count { display: inline-flex; gap: 6px; align-items: baseline; font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.lw-console-funnel-share, .lw-console-funnel-hint { color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-console-funnel-error, .lw-console-counters-error { display: flex; gap: 12px; align-items: center; color: var(--lw-color-danger); }
.lw-console-counters { display: flex; flex-direction: column; gap: 12px; }
.lw-console-counters > .lw-console-range { justify-content: flex-end; }
`;
