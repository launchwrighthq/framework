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
`;
