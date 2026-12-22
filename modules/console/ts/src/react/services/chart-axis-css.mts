// The CSS of the HTML axis values and the grid line of a hand-drawn chart.
export const CHART_AXIS_CSS = `
span.lw-console-chart-tick { position: absolute; font-size: 11px; line-height: 1; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; white-space: nowrap; pointer-events: none; }
span.lw-console-chart-tick[data-axis="y"] { left: 0; width: 40px; text-align: right; transform: translateY(50%); }
span.lw-console-chart-tick[data-axis="x"] { bottom: 0; transform: translateX(-50%); }
.lw-console-chart-grid { stroke: var(--lw-console-line); stroke-width: 1; stroke-dasharray: 3 3; }
`;
