// The CSS of the kit world map. It reads the theme variables like the rest
// of the console.
export const WORLD_MAP_CSS = `
.lw-console-map { position: relative; min-height: 200px; }
.lw-console-map > svg { display: block; width: 100%; height: auto; }
.lw-console-map > svg path { fill: var(--lw-color-on-surface-variant); stroke: var(--lw-color-surface-container-lowest); stroke-width: .5; transition: fill-opacity .15s; }
.lw-console-map > svg path[data-on="true"] { fill: var(--lw-color-primary); }
.lw-console-map > svg path[data-hovered="true"] { stroke: var(--lw-color-on-surface); stroke-width: 1; }
.lw-console-map > svg circle { fill: var(--lw-color-primary); stroke: var(--lw-color-surface-container-lowest); stroke-width: .75; transition: fill-opacity .15s; }
.lw-console-map > svg circle[data-hovered="true"] { stroke: var(--lw-color-on-surface); stroke-width: 1; }
.lw-console-map-tip { position: absolute; z-index: 10; display: grid; gap: 4px; min-width: 176px; padding: 8px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); box-shadow: 0 4px 12px color-mix(in srgb, var(--lw-color-shadow) 12%, transparent); pointer-events: none; font-size: 13px; }
.lw-console-map-metric { font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--lw-color-on-surface-variant); }
.lw-console-map-tip-line { display: flex; gap: 8px; align-items: baseline; }
.lw-console-map-tip-line > span:first-child { flex: 1; }
.lw-console-map-tip-line > span:last-child { color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-console-map[data-mode="bubbles"] { container-type: inline-size; overflow: hidden; }
.lw-console-map[data-mode="bubbles"] > svg path { fill-opacity: .16; vector-effect: non-scaling-stroke; }
.lw-console-map .lw-console-map-bubble { fill: var(--lw-console-chart-1, var(--lw-color-primary)); fill-opacity: .72; stroke: var(--lw-color-surface-container-lowest); stroke-width: 1; vector-effect: non-scaling-stroke; transition: r .5s ease-out, fill-opacity .15s; }
.lw-console-map .lw-console-map-bubble[data-hovered="true"] { fill-opacity: .95; stroke: var(--lw-color-on-surface); }
.lw-console-map-labels { pointer-events: none; }
.lw-console-map-labels text { fill: var(--lw-color-on-surface-variant); stroke: var(--lw-color-surface-container-lowest); stroke-linejoin: round; paint-order: stroke; font-family: var(--lw-font-sans); }
.lw-console-map[data-zoom] > svg { touch-action: pan-y; user-select: none; }
.lw-console-map[data-zoom]:not([data-zoom="1.00"]) > svg { cursor: grab; }
.lw-console-map-zoom { position: absolute; top: 12px; right: 12px; display: grid; gap: 4px; }
.lw-console-map-zoom button { width: 32px; height: 32px; min-height: 32px; padding: 0; justify-content: center; }
.lw-console-map-zoom button:not(:focus-visible) { box-shadow: none; }
@container (max-width: 560px) { .lw-console-map-labels { display: none; } }
@media (prefers-reduced-motion: reduce) { .lw-console-map > svg path, .lw-console-map > svg circle { transition: none; } }
`;
