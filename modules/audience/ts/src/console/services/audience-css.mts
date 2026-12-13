// The layout CSS of the Audience page. The page renders it in a React `<style>` with an `href`, so
// React puts it in the head once, and a project wires nothing. It reads the `--lw-*` variables of
// the theme CSS and the console classes of `CONSOLE_CSS`.
export const AUDIENCE_CSS = `
.lw-audience-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-flow: row dense; gap: 16px; }
.lw-audience-slot { display: grid; min-width: 0; }
.lw-audience-slot[data-wide="true"] { grid-column: 1 / -1; }
.lw-audience-slot:empty { display: none; }
@media (max-width: 1023px) { .lw-audience-grid { grid-template-columns: minmax(0, 1fr); } }
.lw-audience-card-body { display: grid; gap: 16px; }
.lw-audience-range { display: contents; margin: 0; padding: 0; border: 0; min-width: 0; }
.lw-audience-line { box-sizing: border-box; width: 40%; padding: 5px 0; }
.lw-audience-overline { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--lw-color-on-surface-variant); }
.lw-audience-subhead { margin: 0 0 4px; font-size: 14px; font-weight: 500; color: var(--lw-color-on-surface-variant); }
.lw-audience-note { margin: 0; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-audience-groups { display: grid; gap: 20px; }
.lw-audience-groups h3 { margin-bottom: 8px; }
.lw-audience-columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 24px; }
.lw-audience-column { display: grid; gap: 8px; align-content: start; }
.lw-audience-geo { display: grid; grid-template-columns: minmax(0, 3fr) minmax(280px, 2fr); gap: 24px; align-items: start; }
@media (max-width: 1023px) { .lw-audience-geo { grid-template-columns: minmax(0, 1fr); } }
.lw-audience-geo-list { display: grid; gap: 12px; }
.lw-audience-map { position: relative; min-height: 200px; }
.lw-audience-map svg { display: block; width: 100%; height: auto; }
.lw-audience-map path { fill: var(--lw-color-on-surface-variant); stroke: var(--lw-color-surface-container-lowest); stroke-width: .5; transition: fill-opacity .15s; }
.lw-audience-map path[data-on="true"] { fill: var(--lw-color-primary); }
.lw-audience-map path[data-hovered="true"] { stroke: var(--lw-color-on-surface); stroke-width: 1; }
.lw-audience-map circle { fill: var(--lw-color-primary); stroke: var(--lw-color-surface-container-lowest); stroke-width: .75; transition: fill-opacity .15s; }
.lw-audience-map circle[data-hovered="true"] { stroke: var(--lw-color-on-surface); stroke-width: 1; }
.lw-audience-map-tip { position: absolute; z-index: 10; display: grid; gap: 4px; min-width: 176px; padding: 8px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); box-shadow: 0 4px 12px color-mix(in srgb, var(--lw-color-shadow) 12%, transparent); pointer-events: none; font-size: 13px; }
.lw-audience-map-tip-line { display: flex; gap: 8px; align-items: baseline; }
.lw-audience-map-tip-line > span:first-child { flex: 1; }
.lw-audience-map-tip-line > span:last-child { color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
`;
