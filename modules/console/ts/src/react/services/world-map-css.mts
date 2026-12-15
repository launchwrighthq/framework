// The CSS of the kit world map. `CONSOLE_CSS` holds it; it reads the theme variables like the rest
// of the console.
export const WORLD_MAP_CSS = `
.lw-console-map { position: relative; min-height: 200px; }
.lw-console-map svg { display: block; width: 100%; height: auto; }
.lw-console-map path { fill: var(--lw-color-on-surface-variant); stroke: var(--lw-color-surface-container-lowest); stroke-width: .5; transition: fill-opacity .15s; }
.lw-console-map path[data-on="true"] { fill: var(--lw-color-primary); }
.lw-console-map path[data-hovered="true"] { stroke: var(--lw-color-on-surface); stroke-width: 1; }
.lw-console-map circle { fill: var(--lw-color-primary); stroke: var(--lw-color-surface-container-lowest); stroke-width: .75; transition: fill-opacity .15s; }
.lw-console-map circle[data-hovered="true"] { stroke: var(--lw-color-on-surface); stroke-width: 1; }
.lw-console-map-tip { position: absolute; z-index: 10; display: grid; gap: 4px; min-width: 176px; padding: 8px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); box-shadow: 0 4px 12px color-mix(in srgb, var(--lw-color-shadow) 12%, transparent); pointer-events: none; font-size: 13px; }
.lw-console-map-metric { font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--lw-color-on-surface-variant); }
.lw-console-map-tip-line { display: flex; gap: 8px; align-items: baseline; }
.lw-console-map-tip-line > span:first-child { flex: 1; }
.lw-console-map-tip-line > span:last-child { color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: reduce) { .lw-console-map path, .lw-console-map circle { transition: none; } }
`;
