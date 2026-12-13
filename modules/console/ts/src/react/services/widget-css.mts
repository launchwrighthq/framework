// The CSS of the dashboard widget frame. The frame is a size container: below 480 px of frame width
// the range picker, the filters and the menu move to a second row under the title.
export const WIDGET_CSS = `
.lw-console-widget-frame { container: lw-console-widget / inline-size; gap: 12px; padding: 16px 20px; }
.lw-console-widget-top { display: flex; align-items: center; gap: 4px; min-width: 0; }
.lw-console-widget-top > .lw-section-head { flex: 1; }
.lw-console-widget-grip { display: inline-grid; place-items: center; flex: none; width: 20px; height: 32px; margin-left: -8px; border-radius: var(--lw-radius-sm); color: var(--lw-color-on-surface-variant); cursor: grab; }
.lw-console-widget-grip:active { cursor: grabbing; }
.lw-console-widget-head .lw-section-head__actions { gap: 4px; }
.lw-console-widget-head .lw-console-range { gap: 4px; align-items: center; }
.lw-console-widget-head .lw-select__label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.lw-console-widget-head .lw-select__field { height: 32px; border-color: transparent; background-color: transparent; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-console-widget-head .lw-select__field:hover { background-color: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-widget-range { position: relative; display: inline-flex; align-items: center; }
.lw-console-widget-calendar { position: absolute; left: 10px; z-index: 1; color: var(--lw-color-on-surface-variant); pointer-events: none; }
.lw-console-widget-range .lw-select__field { padding-left: 32px; }
.lw-console-widget-body { min-width: 0; }
.lw-console-widget-error { display: flex; align-items: center; gap: 8px; margin: 0; min-width: 0; color: var(--lw-color-danger); }
.lw-console-widget-error-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@container lw-console-widget (width < 480px) {
  .lw-console-widget-head .lw-section-head__layout { grid-template-columns: minmax(0, 1fr); grid-template-areas: "line" "description" "actions"; }
  .lw-console-widget-head .lw-section-head__actions { justify-content: flex-start; margin-top: 8px; }
}
`;
