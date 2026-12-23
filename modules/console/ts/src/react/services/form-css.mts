// The CSS of the form layout: the sections, the typed fields, the JSON editor, the permission leaves
// and the sticky footer.
export const FORM_CSS = `
.lw-console-leaf-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
.lw-console-leaves { display: flex; flex-wrap: wrap; align-content: flex-start; gap: 8px 20px; min-width: 0; margin: 0; padding: 10px 14px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); }
.lw-console-leaves legend { padding: 0 6px; font-size: 12px; font-weight: 600; color: var(--lw-color-on-surface-variant); }
.lw-console-chip-picker { gap: 6px; }
.lw-console-chip-picker .lw-toggle-group__item { height: 32px; padding: 0 12px; border-radius: 10px; }
.lw-console-chip-picker .lw-toggle-group__item--on, .lw-console-chip-picker .lw-toggle-group__item--on:hover { border-color: var(--lw-color-primary); background: color-mix(in srgb, var(--lw-color-primary) 8%, transparent); color: var(--lw-color-primary); }
.lw-console-chip-picker .lw-toggle-group__item--on:active { background: color-mix(in srgb, var(--lw-color-primary) 16%, transparent); }
.lw-console-form-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; align-items: start; }
.lw-console-form-layout[data-aside="true"] { grid-template-columns: minmax(0, 1fr) clamp(280px, 40%, 440px); }
.lw-console-form-main { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.lw-console-form-aside { position: sticky; top: 88px; min-width: 0; }
.lw-console-form-section { border-radius: var(--lw-console-card-radius); box-shadow: var(--lw-console-card-shadow); }
.lw-form-section__body > .lw-console-typed-field[data-kind="choice"] { grid-column: 1 / -1; }
.lw-console-typed-field { display: grid; gap: 6px; }
.lw-console-json-editor { display: grid; gap: 6px; justify-items: start; }
.lw-console-json-editor textarea { box-sizing: border-box; justify-self: stretch; min-height: 160px; padding: 10px 12px; font: 13px/1.5 var(--lw-font-mono); resize: vertical; }
.lw-console-sticky-footer { position: sticky; bottom: 0; z-index: 10; grid-column: 1 / -1; display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin: 0 -32px -48px; padding: 12px 32px; border-top: 1px solid var(--lw-color-outline-variant); background: var(--lw-color-surface-container-lowest); }
@media (max-width: 1024px) {
  .lw-console-form-layout[data-aside="true"], .lw-console-form-section > .lw-form-section__body[data-columns="2"] { grid-template-columns: minmax(0, 1fr); }
  .lw-console-form-aside { position: static; }
  .lw-console-sticky-footer { margin: 0 -16px -40px; padding: 12px 16px; }
}
.lw-console-leaf-areas { display: grid; gap: 20px; }
.lw-console-leaf-area { display: grid; gap: 8px; }
.lw-console-leaf-area h3 { margin: 0; color: var(--lw-color-on-surface-variant); font-size: 12px; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; }
`;
