// The CSS of the settings page: one row per key, with the editor beside the text on a wide card.
export const SETTING_CSS = `
.lw-console-settings-group { container-type: inline-size; }
.lw-console-settings-group > .lw-card__body > * + * { margin-top: 0; }
.lw-console-setting { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; padding: 20px 0; border-top: 1px solid var(--lw-console-line); }
.lw-console-setting:first-child { padding-top: 4px; border-top: 0; }
.lw-console-setting:last-child { padding-bottom: 0; }
.lw-console-setting-info { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.lw-console-setting-key { margin: 0; font: 600 13px/1.4 var(--lw-font-mono); overflow-wrap: anywhere; }
.lw-console-setting-text { margin: 0; color: var(--lw-color-on-surface-variant); }
.lw-console-setting-badges { display: flex; flex-wrap: wrap; gap: 6px; margin: 2px 0 0; }
.lw-console-setting-edit { min-width: 0; margin: 0; }
@container (min-width: 760px) { .lw-console-setting { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 32px; } }
`;
