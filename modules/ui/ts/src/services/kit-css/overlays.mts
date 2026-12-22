// The rules of the overlays module: dialog, sheet, popover, reason dialog, toast and the tooltips.
import { FEEDBACK, FOCUS_RING, type KitCssPart, outlineControl, outlineStates } from './shared.mts';

// Leaves out an element whose actions row belongs to a sheet nested in it.
const OUTER = ':not(:has(.lw-sheet .lw-sheet__actions))';

export const OVERLAYS_PART: KitCssPart = {
  name: 'overlays',
  components: ['dialog', 'sheet', 'popover', 'reason', 'toast', 'tooltip', 'info-tooltip', 'overflow-text'],
  contexts: [],
  css: `.lw-dialog__backdrop { position: fixed; inset: 0; display: grid; place-items: center; padding: 16px; background: var(--lw-scrim); z-index: 50; }
.lw-dialog {
  width: min(560px, 100%);
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 24px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-lg);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/1.5 var(--lw-font-sans);
}
.lw-dialog__title { margin: 0 0 12px; font-size: 18px; font-weight: 500; }
.lw-dialog__description { margin: 0 0 16px; color: var(--lw-color-on-surface-variant); }

.lw-toast__region { position: fixed; right: 16px; bottom: 16px; display: grid; gap: 8px; z-index: 60; }
.lw-toast {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 280px;
  padding: 12px 16px;
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-inverse-surface);
  color: var(--lw-color-inverse-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/1.4 var(--lw-font-sans);
}
.lw-toast--error { background: var(--lw-color-danger-container); color: var(--lw-color-on-danger-container); }
.lw-toast--warning { background: var(--lw-color-warning-container); color: var(--lw-color-on-warning-container); }
.lw-toast--info { background: var(--lw-color-info-container); color: var(--lw-color-on-info-container); }
.lw-toast__message { flex: 1; }
.lw-toast__close { display: inline-grid; place-items: center; margin: -4px; padding: 4px; border: 0; border-radius: var(--lw-radius-sm); background: none; color: inherit; font: inherit; cursor: pointer; transition: ${FEEDBACK}; }
.lw-toast__close:hover { background: color-mix(in srgb, currentColor calc(var(--lw-state-hover) * 2), transparent); }
.lw-toast__close:active { background: color-mix(in srgb, currentColor calc(var(--lw-state-pressed) * 2), transparent); }
.lw-toast__close svg { width: 16px; height: 16px; }

.lw-tooltip { position: relative; display: inline-flex; }
.lw-tooltip:has(> .lw-overflow-text) { display: flex; min-width: 0; max-width: 100%; }
.lw-tooltip__bubble {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 8px;
  border-radius: 8px;
  background: var(--lw-color-inverse-surface);
  color: var(--lw-color-inverse-on-surface);
  font: 12px/1.4 var(--lw-font-sans);
  white-space: nowrap;
  pointer-events: none;
  z-index: 40;
}
.lw-tooltip__bubble[hidden] { display: none; }

.lw-toast--success { background: var(--lw-color-success-container); color: var(--lw-color-on-success-container); }
.lw-toast__region--top { top: 16px; bottom: auto; left: 50%; right: auto; transform: translateX(-50%); }
.lw-toast__region--top-end { top: 16px; bottom: auto; }
.lw-toast__region--bottom { left: 50%; right: auto; transform: translateX(-50%); }
/* While a modal overlay is open: away from the actions at the bottom of a dialog. It follows the placement rules, so it wins. */
.lw-toast__region--clear { top: 16px; bottom: auto; left: 50%; right: auto; transform: translateX(-50%); }

/* Overlays: sheet, popover and the reason dialog. */
.lw-sheet__backdrop { position: fixed; inset: 0; display: flex; background: var(--lw-scrim); z-index: 50; }
.lw-sheet {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(480px, 100%);
  max-height: 100%;
  overflow: auto;
  margin-left: auto;
  padding: 24px;
  background: var(--lw-color-surface-container-low);
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/1.5 var(--lw-font-sans);
}
.lw-sheet--left { margin-left: 0; margin-right: auto; }
.lw-sheet--bottom { width: 100%; max-height: 85vh; margin: auto 0 0; border-radius: var(--lw-radius-lg) var(--lw-radius-lg) 0 0; }
.lw-sheet:is(.lw-sheet--sm, .lw-sheet--md, .lw-sheet--lg, .lw-sheet--xl, .lw-sheet--2xl, .lw-sheet--3xl) { box-sizing: border-box; }
.lw-sheet--sm { width: min(384px, 100%); }
.lw-sheet--md { width: min(448px, 100%); }
.lw-sheet--lg { width: min(512px, 100%); }
.lw-sheet--xl { width: min(576px, 100%); }
.lw-sheet--2xl { width: min(672px, 100%); }
.lw-sheet--3xl { width: min(768px, 100%); }
/* The actions row may sit deep in the body, in a form. Each element from the panel down to the row
   becomes a column that fills the panel, so the row reaches the bottom of a short body too. A sheet
   that only holds another sheet with actions, and that other panel, stay out. */
.lw-sheet:has(.lw-sheet__actions)${OUTER} { padding-bottom: 0; scroll-padding-bottom: 72px; }
.lw-sheet__body:has(.lw-sheet__actions)${OUTER},
.lw-sheet__body :has(.lw-sheet__actions):not(.lw-sheet, [hidden])${OUTER} { display: flex; flex: 1 0 auto; flex-direction: column; align-items: stretch; }
.lw-sheet__body:has(> .lw-sheet__actions), .lw-sheet__body :has(> .lw-sheet__actions) { gap: 16px; }
.lw-sheet__actions {
  position: sticky;
  bottom: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin: auto -24px 0;
  padding: 16px 24px;
  border-top: 1px solid var(--lw-color-outline-variant);
  background: var(--lw-color-surface-container-low);
}
.lw-sheet__actions > :is(p, span):first-child:not(.lw-tooltip) { min-width: 0; margin: 0 auto 0 0; color: var(--lw-color-on-surface-variant); }
.lw-sheet__header { display: flex; align-items: center; gap: 8px; }
.lw-sheet__title { flex: 1; margin: 0; font-size: 20px; font-weight: 500; }
.lw-sheet__description { margin: 0; color: var(--lw-color-on-surface-variant); }
.lw-sheet__close { display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: none; color: inherit; cursor: pointer; transition: ${FEEDBACK}; }
.lw-sheet__close:hover { background: var(--lw-color-surface-container); }
.lw-sheet__close:active { background: var(--lw-color-surface-container-high); }
.lw-sheet__close svg { width: 16px; height: 16px; }
.lw-dialog:focus-visible, .lw-toast__close:focus-visible, .lw-sheet__close:focus-visible, .lw-sheet:focus-visible, .lw-popover__trigger:focus-visible,
.lw-info-tooltip:focus-visible, .lw-overflow-text:focus-visible ${FOCUS_RING}
.lw-popover { position: relative; display: inline-block; }
${outlineControl('.lw-popover__trigger')}
${outlineStates(['.lw-popover__trigger'])}
.lw-popover__panel {
  position: fixed;
  inset: auto;
  margin: 0;
  min-width: 220px;
  padding: 12px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  z-index: 40;
}
.lw-popover__panel[hidden] { display: none; }
.lw-reason { display: grid; gap: 16px; }
.lw-reason__actions { display: flex; justify-content: flex-end; gap: 8px; }

.lw-info-tooltip {
  display: inline-grid;
  place-items: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: var(--lw-radius-full);
  background: none;
  color: var(--lw-color-on-surface-variant);
  cursor: help;
  vertical-align: middle;
}
.lw-info-tooltip svg { width: 14px; height: 14px; }
.lw-info-tooltip:hover { color: var(--lw-color-on-surface); }
.lw-overflow-text { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (prefers-reduced-motion: reduce) {
  .lw-toast__close, .lw-sheet__close, .lw-popover__trigger { transition: none; }
  .lw-popover__trigger:active { transform: none; }
}
`,
};
