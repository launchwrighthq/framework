// The CSS of the console tokens on the kit controls and of the page building blocks: tabs of a top
// entry, header counters, filter chips, grid cells, the form layout, the date field and the phone
// preview. `:where(.lw-console)` keeps a token rule as weak as the kit rule it follows, so a rule of
// a console part still wins over it.
export const PAGE_KIT_CSS = `
:where(.lw-console) .lw-button { border-radius: var(--lw-console-radius); font-weight: 500; }
:where(.lw-console) :is(.lw-input__field, .lw-select__field, .lw-textarea__field, .lw-console-date-trigger) { border-radius: var(--lw-console-radius); border-color: var(--lw-console-input-line); }
:where(.lw-console) :is(.lw-card, .lw-stat-card) { padding: 20px; border-radius: var(--lw-console-card-radius); box-shadow: var(--lw-console-card-shadow); }
.lw-console-grid-toolbar :is(.lw-button, .lw-input__field, .lw-select__field, .lw-toggle-group__item) { height: 32px; }
.lw-console-grid-toolbar .lw-console-chips { order: -1; }
.lw-console-grid-progress { top: calc(var(--lw-console-row) - 2px); }
.lw-console-sort { display: inline-flex; gap: 4px; align-items: center; }
.lw-console-sort-icon { display: inline-grid; color: var(--lw-color-outline); }
.lw-console-sort-icon[data-sorted] { color: var(--lw-console-ink); }
.lw-console-resize::after { content: ""; position: absolute; top: 50%; right: 2px; width: 1px; height: 16px; transform: translateY(-50%); background: var(--lw-color-outline-variant); }
.lw-console-table th:last-child .lw-console-resize::after { display: none; }
.lw-console-parent-tabs { display: flex; gap: 4px; margin-top: -8px; overflow-x: auto; scrollbar-width: none; }
.lw-console-parent-tab { padding: 8px 12px; border-bottom: 2px solid transparent; color: var(--lw-color-on-surface-variant); font: 500 14px/20px var(--lw-font-sans); text-decoration: none; white-space: nowrap; }
.lw-console-parent-tab:hover { color: var(--lw-console-ink); }
.lw-console-parent-tab[aria-current="page"] { border-bottom-color: var(--lw-console-ink); color: var(--lw-console-ink); }
.lw-console-parent-tab:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); border-radius: 8px; }
.lw-console-header-counters { display: inline-flex; gap: 16px; align-items: center; }
.lw-console-header-counters:empty { display: none; }
.lw-console-header-counter { display: inline-flex; gap: 4px; align-items: center; font: 600 13px/1 var(--lw-font-sans); font-variant-numeric: tabular-nums; color: var(--lw-console-ink); }
.lw-console-last-update { font-size: 12px; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lw-console-env-pill { height: 22px; padding: 0 10px; text-transform: uppercase; letter-spacing: .02em; font-weight: 600; }
.lw-console-env-pill.lw-badge--warning { background: var(--lw-color-warning); color: var(--lw-color-on-warning); }
.lw-console-env-pill.lw-badge--error { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
@media (min-width: 1025px) {
  .lw-console-stat-strip[data-cells="3"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .lw-console-stat-strip[data-cells="4"] { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .lw-console-stat-strip[data-cells="5"] { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .lw-console-stat-strip[data-cells="6"] { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
.lw-console-chips { gap: 2px; }
.lw-console-chips .lw-toggle-group__item { height: 32px; padding: 0 12px; border: 0; border-radius: 10px; background: transparent; box-shadow: none; color: var(--lw-console-ink); font-weight: 500; }
.lw-console-chips .lw-toggle-group__item--on, .lw-console-chips .lw-toggle-group__item--on:hover { background: var(--lw-color-surface-container-high); color: var(--lw-console-ink); }
.lw-console-chip-count { margin-left: 6px; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-console-chip-picker { gap: 6px; }
.lw-console-chip-picker .lw-toggle-group__item { height: 32px; padding: 0 12px; border-radius: 10px; }
.lw-console-chip-picker .lw-toggle-group__item--on, .lw-console-chip-picker .lw-toggle-group__item--on:hover { border-color: var(--lw-color-primary); background: color-mix(in srgb, var(--lw-color-primary) 8%, transparent); color: var(--lw-color-primary); }
.lw-console-person { display: inline-flex; gap: 10px; align-items: center; min-width: 0; max-width: 100%; }
.lw-console-person-avatar { flex: none; width: 28px; height: 28px; background: var(--lw-color-surface-container); color: var(--lw-console-ink); font-size: 11px; font-weight: 600; }
.lw-console-person .lw-console-lines > .lw-console-cut:first-child { font-weight: 500; }
.lw-console-time-cell { display: inline-flex; }
.lw-console-pill { height: 22px; padding: 0 9px; font-weight: 500; }
.lw-console-pill[data-tone="primary"] { background: var(--lw-color-primary); color: var(--lw-color-on-primary); }
.lw-console-pill[data-tone="warning"] { background: var(--lw-color-warning); color: var(--lw-color-on-warning); }
.lw-console-pill[data-tone="error"] { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-console-pill[data-tone="success"] { background: var(--lw-color-success-container); color: var(--lw-color-on-success-container); }
.lw-console-pill[data-tone="info"] { background: var(--lw-color-info-container); color: var(--lw-color-on-info-container); }
.lw-console-pill[data-tone="neutral"] { background: var(--lw-color-surface-container-high); color: var(--lw-console-ink); }
.lw-console-form-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; align-items: start; }
.lw-console-form-layout[data-aside="true"] { grid-template-columns: minmax(0, 1fr) minmax(280px, 440px); }
.lw-console-form-main { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.lw-console-form-aside { position: sticky; top: 88px; min-width: 0; }
.lw-console-form-section { border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-card-radius); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-console-card-shadow); }
.lw-console-form-section-head { display: flex; gap: 6px; align-items: center; min-height: 60px; padding: 12px 24px; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-console-form-section-head h2 { margin: 0; font-size: 18px; font-weight: 500; line-height: 1.3; }
.lw-console-form-section-actions { display: flex; gap: 8px; align-items: center; margin-left: auto; }
.lw-console-form-fields { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; padding: 20px 24px 24px; }
.lw-console-form-fields[data-columns="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.lw-console-form-fields > :is([data-wide="true"], .lw-console-typed-field[data-kind="choice"]) { grid-column: 1 / -1; }
.lw-console-field { display: grid; gap: 6px; min-width: 0; }
.lw-console-field-head { display: flex; gap: 6px; align-items: center; font-weight: 500; }
.lw-console-field :is(.lw-input__field, .lw-textarea__field) { width: 100%; box-sizing: border-box; }
.lw-console-field-foot { display: flex; gap: 12px; align-items: baseline; justify-content: space-between; font-size: 12px; color: var(--lw-color-on-surface-variant); }
.lw-console-field-hint, .lw-console-field-error { margin: 0; }
.lw-console-field-error { color: var(--lw-color-error); }
.lw-console-field-count { margin-left: auto; font-variant-numeric: tabular-nums; white-space: nowrap; }
.lw-console-field-count[data-over="true"] { color: var(--lw-color-error); }
.lw-console-typed-field { display: grid; gap: 6px; }
.lw-console-json-editor { display: grid; gap: 6px; justify-items: start; }
.lw-console-json-editor textarea { box-sizing: border-box; justify-self: stretch; min-height: 160px; padding: 10px 12px; font: 13px/1.5 var(--lw-font-mono); resize: vertical; }
.lw-console-form > [data-wide="true"] { grid-column: 1 / -1; }
.lw-console-sticky-footer { position: sticky; bottom: 0; z-index: 10; grid-column: 1 / -1; display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin: 0 -32px -48px; padding: 12px 32px; border-top: 1px solid var(--lw-color-outline-variant); background: var(--lw-color-surface-container-lowest); }
.lw-console-overlay-form { max-width: none; }
.lw-console-overlay-actions { padding-top: 8px; }
.lw-console-form-sheet { width: min(560px, 100vw); }
.lw-console-date-field { display: grid; gap: 6px; min-width: 0; }
.lw-console-date-label { font-weight: 500; }
.lw-console-date-trigger { display: inline-flex; gap: 8px; align-items: center; width: 100%; height: 36px; padding: 0 12px; border: 1px solid var(--lw-console-input-line); background: var(--lw-color-surface-container-lowest); color: var(--lw-console-ink); font: inherit; text-align: left; cursor: pointer; }
.lw-console-date-trigger [data-empty="true"] { color: var(--lw-color-on-surface-variant); }
.lw-console-calendar { display: grid; gap: 8px; width: 264px; }
.lw-console-calendar-head { display: flex; align-items: center; justify-content: space-between; font-weight: 500; }
.lw-console-calendar-head .lw-console-icon-button { width: 32px; height: 32px; }
.lw-console-calendar-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
.lw-console-calendar-weekday { display: grid; place-items: center; height: 28px; font-size: 12px; color: var(--lw-color-on-surface-variant); }
.lw-console-calendar-day { height: 34px; border: 0; border-radius: 10px; background: transparent; color: var(--lw-console-ink); font: inherit; font-variant-numeric: tabular-nums; cursor: pointer; }
.lw-console-calendar-day[data-out="true"] { color: var(--lw-color-outline); }
.lw-console-calendar-day:hover { background: var(--lw-color-surface-container); }
.lw-console-calendar-day[aria-pressed="true"] { background: var(--lw-color-primary); color: var(--lw-color-on-primary); }
.lw-console-calendar-day:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-date-time { display: flex; gap: 6px; align-items: end; margin-top: 8px; }
.lw-console-date-time .lw-select__label { font-size: 12px; }
.lw-console-date-actions { display: flex; gap: 8px; justify-content: space-between; margin-top: 8px; }
.lw-console-phone { margin: 0 auto; width: min(320px, 100%); aspect-ratio: 9 / 18; padding: 10px; border-radius: 44px; background: #000000; box-shadow: var(--lw-console-card-shadow); }
.lw-console-phone-screen { display: flex; flex-direction: column; justify-content: flex-end; height: 100%; padding: 16px 12px; overflow: hidden; border-radius: 36px; background: #000000; }
.lw-console-phone-empty { margin: auto; color: #a3a3a3; font-size: 14px; text-align: center; }
.lw-console-phone-message { display: grid; gap: 6px; justify-items: start; }
.lw-console-phone-sender { font-size: 12px; font-weight: 600; color: #d4d4d4; }
.lw-console-phone-bubble { display: grid; gap: 4px; max-width: 100%; overflow: hidden; border-radius: 14px 14px 14px 4px; background: #1f1f1f; color: #ffffff; font-size: 14px; line-height: 1.4; }
.lw-console-phone-image { display: block; width: 100%; max-height: 180px; object-fit: cover; }
.lw-console-phone-title { padding: 8px 12px 0; }
.lw-console-phone-body { margin: 0; padding: 0 12px 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.lw-console-phone-title:last-child { padding-bottom: 8px; }
.lw-console-phone-buttons { display: grid; gap: 4px; width: 100%; }
.lw-console-phone-button { padding: 8px; border-radius: 10px; background: #2a2a2a; color: #ffffff; font-size: 13px; text-align: center; }
@media (max-width: 1024px) {
  .lw-console-form-layout[data-aside="true"], .lw-console-form-fields[data-columns="2"] { grid-template-columns: minmax(0, 1fr); }
  .lw-console-form-aside { position: static; }
  .lw-console-sticky-footer { margin: 0 -16px -40px; padding: 12px 16px; }
  .lw-console-last-update, .lw-console-header-counters { display: none; }
}
`;
