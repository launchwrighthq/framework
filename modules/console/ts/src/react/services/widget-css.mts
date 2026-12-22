// The CSS of the dashboard widget frame. The frame is a size container: below 480 px of frame width
// the range picker and the filters move to a second row under the title, and the menu stays at the
// right end of the title line. A refetch dims the body; the kit card rules draw the progress bar.
export const WIDGET_CSS = `
.lw-console-widget-frame { container: lw-console-widget / inline-size; position: relative; gap: 12px; padding: 20px; }
.lw-console-widget-top { display: flex; flex: none; align-items: center; gap: 4px; min-width: 0; min-height: 32px; }
.lw-console-widget-top > .lw-section-head { flex: 1; }
.lw-console-widget-grip { display: inline-grid; place-items: center; flex: none; width: 20px; height: 32px; margin: 0 0 0 -8px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-color-on-surface-variant); cursor: grab; touch-action: none; }
.lw-console-widget-grip:is(:hover, [aria-pressed="true"]) { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-widget-grip:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-widget-grip:active { cursor: grabbing; }
.lw-console-widget-entity { display: inline-flex; gap: 8px; align-items: center; min-width: 0; color: var(--lw-color-on-surface-variant); }
.lw-console-widget-head .lw-section-head__actions { gap: 4px; }
.lw-console-widget-head .lw-select__label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.lw-console-widget-head .lw-select__field { height: 32px; border-color: transparent; background-color: transparent; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-console-widget-head .lw-select__field:hover { background-color: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-widget-body { min-width: 0; }
.lw-card--refreshing > .lw-console-widget-body { opacity: .6; transition: opacity .15s ease; }
.lw-console-widget-error { display: flex; align-items: center; gap: 8px; margin: 0; min-width: 0; color: var(--lw-color-danger); }
.lw-console-widget-error-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* The frame of a bleed widget has no padding: the head floats over the body on a wash of the card colour. */
.lw-console-widget-frame[data-bleed] { padding: 0; overflow: hidden; }
.lw-console-widget-frame[data-bleed] > .lw-console-widget-top { position: absolute; inset: 0 0 auto; z-index: 1; padding: 20px 20px 16px; background: linear-gradient(to bottom, var(--lw-color-surface-container-lowest) 40%, transparent); }
.lw-console-widget-frame[data-bleed] > .lw-card__progress { z-index: 2; }
.lw-console-widget-frame[data-bleed] > .lw-console-widget-body { display: flex; flex: 1; flex-direction: column; }
.lw-console-widget-frame[data-bleed] > .lw-console-widget-body > * { flex: 1; min-width: 0; }
.lw-console-widget-frame[data-bleed] .lw-console-widget-error { padding: 72px 20px 20px; }
@container lw-console-widget (width < 480px) {
  .lw-console-widget-top { align-items: flex-start; min-height: 0; }
  .lw-console-widget-grip { margin-block: -6px; }
  .lw-console-widget-top:has(> .lw-console-widget-grip) .lw-section-head__actions { margin-left: -16px; }
  .lw-console-widget-head .lw-section-head__layout { grid-template-columns: minmax(0, 1fr); grid-template-areas: "line" "description" "actions"; }
  .lw-console-widget-head .lw-section-head__actions { justify-content: flex-start; margin-top: 8px; }
  .lw-console-widget-head .lw-section-head__actions:not(:has(> :not(.lw-console-widget-menu))) { margin-top: 0; }
  .lw-console-widget-head .lw-section-head__line { padding-right: 36px; }
  /* The 32 px trigger centred on the 20 px title line under the 20 px card padding. */
  .lw-console-widget-head .lw-console-widget-menu { position: absolute; top: 14px; right: 20px; }
}
`;
