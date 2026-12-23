// The CSS of the console charts and figures: the chart frame, the legend, the tooltip box, the
// compare badge, the stat strip, the range select, the funnel and the counter group.
const SR_ONLY = 'position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;';
const SHADOW_XS = '0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent)';
const MUTED = 'color: var(--lw-color-on-surface-variant);';

const FRAME = `
.lw-console { --lw-console-chart-1: var(--lw-data-1); --lw-console-chart-2: var(--lw-data-2); --lw-console-chart-3: var(--lw-data-3); --lw-console-chart-4: var(--lw-data-4); --lw-console-chart-5: var(--lw-data-5); --lw-console-chart-6: var(--lw-data-6); }
.lw-console-chart { margin: 0; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.lw-console-chart-plot { position: relative; min-width: 0; }
.lw-console-chart-plot[data-axis="text"] { padding: 16px 0 20px 48px; }
.lw-console-chart-plot[data-axis="text"] svg { width: 100%; height: 100%; overflow: visible; }
.lw-console-chart-plot .recharts-surface { overflow: visible; }
.lw-console-chart-plot .recharts-surface:focus { outline: none; }
.lw-console-chart-plot .recharts-surface:focus-visible { outline: 2px solid var(--lw-color-primary); outline-offset: 2px; border-radius: var(--lw-radius-sm); }
.lw-console-chart-axis { position: absolute; font-size: 11px; ${MUTED} font-variant-numeric: tabular-nums; }
.lw-console-chart-top { top: 8px; left: 0; }
.lw-console-chart-bottom { bottom: 16px; left: 0; }
.lw-console-chart-first { bottom: 0; left: 48px; }
.lw-console-chart-last { bottom: 0; right: 0; }
text.lw-console-chart-tick { font-size: 11px; font-variant-numeric: tabular-nums; }
.lw-console-chart-note { display: grid; place-items: center; height: 100%; ${MUTED} }
.lw-console-chart-legend { display: flex; justify-content: center; }
.lw-console-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 16px; list-style: none; margin: 0; padding: 0; font-size: 12px; }
.lw-console-legend li { display: flex; align-items: center; }
.lw-console-legend button, .lw-console-legend span { display: inline-flex; gap: 6px; align-items: center; }
.lw-console-legend button { all: unset; display: inline-flex; gap: 6px; align-items: center; cursor: pointer; border-radius: var(--lw-radius-sm); }
.lw-console-legend button[aria-pressed="false"] { opacity: .45; }
.lw-console-legend button[aria-disabled="true"] { cursor: default; }
.lw-console-legend button:focus-visible { box-shadow: var(--lw-focus-ring); }
.lw-console-swatch { flex: none; width: 10px; height: 10px; border-radius: 2px; }
.lw-console-swatch[data-mark="line"] { width: 14px; height: 2px; border-radius: 1px; }
.lw-console-legend .lw-console-swatch[data-mark="dashed"] { width: 14px; height: 0; border-radius: 0; border-top: 2px dashed var(--lw-color-outline); }
.lw-console-swatch[data-mark="dot"] { width: 8px; height: 8px; border-radius: 50%; }
.lw-console-chart-tooltip { min-width: 140px; padding: 8px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); box-shadow: var(--lw-shadow-3); font-size: 12px; }
.lw-console-chart-tooltip p { margin: 0; }
.lw-console-chart-tooltip-head { margin-bottom: 4px !important; ${MUTED} font-weight: 500; }
.lw-console-chart-tooltip-row { display: flex; gap: 8px; align-items: center; line-height: 1.6; }
.lw-console-chart-tooltip-row[data-total="true"] { margin-top: 2px !important; padding-top: 2px; border-top: 1px solid var(--lw-color-outline-variant); font-weight: 600; }
.lw-console-chart-tooltip-row[data-note="true"] { padding-left: 16px; ${MUTED} }
.lw-console-chart-tooltip-value { margin-left: auto; padding-left: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
`;

const FIGURES = `
.lw-console-compare { all: unset; display: inline-flex; gap: 3px; align-items: center; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; border-radius: var(--lw-radius-sm); }
button.lw-console-compare { cursor: help; }
button.lw-console-compare:focus-visible { box-shadow: var(--lw-focus-ring); }
.lw-console-compare-icon { width: 14px; height: 14px; }
.lw-console-compare[data-good="true"] { color: var(--lw-color-success); }
.lw-console-compare[data-good="false"] { color: var(--lw-color-danger); }
.lw-console-share { all: unset; margin-left: 6px; font-size: 13px; font-weight: 500; ${MUTED} font-variant-numeric: tabular-nums; }
button.lw-console-share { text-decoration: underline wavy color-mix(in srgb, var(--lw-color-on-surface-variant) 60%, transparent); text-underline-offset: 4px; cursor: help; border-radius: var(--lw-radius-sm); }
button.lw-console-share:focus-visible { box-shadow: var(--lw-focus-ring); }
.lw-console-stat-strip { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.lw-console-stat-box, .lw-console-stat-frame { container-type: inline-size; }
.lw-console-stat-box { overflow: hidden; padding: 4px 8px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); box-shadow: ${SHADOW_XS}; }
.lw-console-stat-strip[data-look="cells"] { gap: 0; overflow: hidden; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.lw-console-stat-strip[data-look="cells"][data-cells="1"] { grid-template-columns: minmax(0, 1fr); }
@container (min-width: 28rem) { .lw-console-stat-strip[data-look="cells"]:is([data-cells="3"], [data-cells="5"], [data-cells="6"]) { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container (min-width: 36rem) { .lw-console-stat-strip[data-look="cells"]:is([data-cells="4"], [data-cells="7"]) { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@container (min-width: 48rem) { .lw-console-stat-strip[data-look="cells"][data-cells="5"] { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
@container (min-width: 60rem) { .lw-console-stat-strip[data-look="cells"][data-cells="7"] { grid-template-columns: repeat(7, minmax(0, 1fr)); } }
@container (min-width: 80rem) { .lw-console-stat-strip[data-look="cells"][data-cells="6"] { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
.lw-console-stat-cell { display: flex; flex-direction: column; gap: 4px; min-width: 0; margin: -1px 0 0 -1px; padding: 10px 14px; border-top: 1px solid var(--lw-color-outline-variant); border-left: 1px solid var(--lw-color-outline-variant); }
.lw-console-stat-cell-head { display: flex; gap: 4px; align-items: center; min-width: 0; height: 18px; font-size: 12px; ${MUTED} }
.lw-console-stat-cell-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-stat-cell-corner { display: inline-flex; gap: 8px; align-items: center; margin-left: auto; flex: none; }
.lw-console-stat-cell-value { display: inline-flex; flex-wrap: wrap; align-items: baseline; font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
.lw-console-stat-cell-value[data-muted="true"] { ${MUTED} }
.lw-console-stat-cell-line { font-size: 12px; ${MUTED} font-variant-numeric: tabular-nums; }
.lw-console-stat-cell-below { display: flex; align-items: center; height: 16px; }
.lw-console-stat-cell-skeleton { width: 64px; margin: 4px 0; }
.lw-console-live-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--lw-color-success); }
.lw-console-counters { display: flex; flex-direction: column; gap: 12px; }
.lw-console-counters > .lw-console-range { justify-content: flex-end; }
.lw-console-counter-rows { display: flex; flex-direction: column; }
.lw-console-counter-rows > * + * { border-top: 1px solid var(--lw-color-outline-variant); }
.lw-console-counters[data-look="cards"] .lw-console-counter-rows { gap: 16px; }
.lw-console-counters[data-look="cards"] .lw-console-counter-rows > * + * { border-top: 0; }
`;

const RANGE = `
.lw-console-range { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
.lw-console-range > .lw-checkbox { min-height: 36px; }
.lw-console-range[data-variant="ghost"] { gap: 4px; align-items: center; }
.lw-console-range-field { position: relative; display: inline-flex; flex-wrap: wrap; gap: 6px 8px; align-items: flex-end; min-width: 0; }
.lw-console-range[data-variant="ghost"] .lw-console-range-field { flex-wrap: nowrap; gap: 0; align-items: center; }
.lw-console-range-label { flex: 0 0 100%; contain: inline-size; margin-inline-end: -8px; font-weight: 500; }
.lw-console-range[data-variant="ghost"] .lw-console-range-label { display: none; }
.lw-console-range-zone { ${MUTED} font-size: 13px; line-height: 36px; }
.lw-console-range[data-variant="ghost"] .lw-console-range-zone { padding-inline-end: 8px; line-height: 32px; }
.lw-console-range-field > .lw-console-icon { position: absolute; left: 10px; z-index: 1; ${MUTED} pointer-events: none; }
.lw-console-range[data-variant="ghost"] .lw-console-range-field > .lw-select .lw-select__label { ${SR_ONLY} }
.lw-console-range[data-variant="ghost"] .lw-console-range-field > .lw-select .lw-select__field { height: 32px; padding-left: 32px; border-color: transparent; background-color: transparent; ${MUTED} font-size: 13px; }
.lw-console-range[data-variant="ghost"] .lw-console-range-field > .lw-select .lw-select__field:not(:focus-visible, [aria-expanded="true"]) { box-shadow: none; }
.lw-console-range[data-variant="ghost"] .lw-console-range-field > .lw-select .lw-select__field:hover { background-color: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-range[data-variant="ghost"] .lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded] { min-width: 0; height: 32px; padding: 0 10px; border-color: transparent; background: transparent; ${MUTED} font-size: 13px; }
.lw-console-range[data-variant="ghost"] .lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded]:not(:focus-visible, [aria-expanded="true"]) { box-shadow: none; }
.lw-console-range[data-variant="ghost"] .lw-date-range-filter .lw-date-range-filter__trigger[aria-expanded]:hover { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
`;

const FUNNEL = `
.lw-console-funnel-set { display: grid; gap: 12px; min-width: 0; }
.lw-console-funnel-pick { justify-self: start; max-width: 100%; }
.lw-console-funnel { margin: 0; display: flex; gap: 12px; min-width: 0; }
.lw-console-funnel[data-orientation="vertical"] { flex-direction: column; gap: 8px; }
.lw-console-funnel-first { flex: none; display: flex; align-items: center; width: 128px; padding-right: 12px; border-right: 1px solid var(--lw-color-outline-variant); }
.lw-console-funnel[data-orientation="vertical"] .lw-console-funnel-first { width: auto; padding: 0 0 12px; border-right: 0; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-console-funnel-steps { flex: 1; display: grid; gap: 0; min-width: 0; list-style: none; margin: 0; padding: 0; font-size: 12px; }
.lw-console-funnel[data-orientation="vertical"] .lw-console-funnel-steps { display: flex; flex-direction: column; }
.lw-console-funnel-tip-root { position: relative; display: flex; width: 100%; height: 100%; }
.lw-console-funnel-step { all: unset; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; gap: 6px; width: 100%; padding: 4px 0; border-radius: var(--lw-radius-sm); text-align: center; cursor: default; }
.lw-console-funnel-step:hover, .lw-console-funnel-step[data-open="true"] { background: color-mix(in srgb, var(--lw-color-on-surface) 5%, transparent); }
.lw-console-funnel-step:focus-visible { box-shadow: var(--lw-focus-ring); }
.lw-console-funnel[data-orientation="vertical"] .lw-console-funnel-steps .lw-console-funnel-step { display: grid; grid-template-columns: 2fr 3fr; grid-template-rows: 18px 26px 20px; gap: 0 16px; align-items: center; justify-items: start; padding: 0; text-align: left; }
.lw-console-funnel[data-orientation="vertical"] .lw-console-funnel-shape { grid-row: 1 / span 3; }
.lw-console-funnel[data-orientation="vertical"] .lw-console-funnel-first .lw-console-funnel-step { align-items: flex-start; text-align: left; }
.lw-console-funnel-shape { display: block; width: 100%; }
.lw-console-funnel-label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 500; ${MUTED} }
.lw-console-funnel-figure { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; }
.lw-console-funnel-count { display: inline-flex; gap: 6px; align-items: baseline; font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
.lw-console-funnel-share { ${MUTED} font-variant-numeric: tabular-nums; }
.lw-console-funnel-tip { position: absolute; z-index: 20; top: calc(100% + 4px); left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; gap: 2px; width: max-content; max-width: 288px; padding: 8px 12px; border-radius: var(--lw-radius-sm); background: var(--lw-color-inverse-surface); color: var(--lw-color-inverse-on-surface); font-size: 12px; pointer-events: none; }
.lw-console-funnel-first .lw-console-funnel-tip { left: 0; transform: none; }
.lw-console-funnel-steps li:last-child .lw-console-funnel-tip, .lw-console-funnel[data-orientation="vertical"] .lw-console-funnel-steps .lw-console-funnel-tip { left: auto; right: 0; transform: none; }
.lw-console-funnel-tip > :first-child { font-weight: 600; }
.lw-console-funnel-tip[hidden] { display: none; }
.lw-console-funnel-error, .lw-console-counters-error { display: flex; gap: 12px; align-items: center; color: var(--lw-color-danger); }
`;

export const CHART_CSS = FRAME + FIGURES + RANGE + FUNNEL;
