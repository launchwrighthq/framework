// The CSS of the console shell: the document, the tokens of `.lw-console`, the header, the page box
// and the crash card. The console owns the document, so the text also sets the margin, the ground
// and the font of `body`.
import { PRESS_TRANSITION } from './press-css.mts';
import { SR_ONLY } from './sr-only-css.mts';

export const SHELL_CSS = `
html, body { margin: 0; }
:root { --lw-console-ink: light-dark(#0a0a0a, var(--lw-color-on-surface)); }
body { background: var(--lw-color-surface-container-lowest); color: var(--lw-console-ink); font: 14px/1.5 var(--lw-font-sans); -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
:where(.lw-console, .lw-console *, .lw-console-screen, .lw-console-screen *), :where(.lw-console *)::before, :where(.lw-console *)::after { box-sizing: border-box; }
.lw-console { --lw-console-line: color-mix(in srgb, var(--lw-color-outline-variant) 70%, transparent); --lw-console-hover: color-mix(in srgb, var(--lw-color-on-surface) 4%, transparent); }
.lw-console { --lw-console-input-line: light-dark(#878787, var(--lw-color-outline)); --lw-console-head-text: light-dark(#595959, var(--lw-color-on-surface-variant)); --lw-console-radius: 12px; --lw-console-card-radius: 20px; --lw-console-card-shadow: 0 1px 3px rgba(0, 0, 0, .1), 0 1px 2px -1px rgba(0, 0, 0, .1); --lw-console-row: 48px; }
.lw-console { --lw-console-sidebar-width: 256px; display: grid; grid-template-columns: var(--lw-console-sidebar-width) minmax(0, 1fr); min-height: 100vh; background: linear-gradient(to right, var(--lw-console-chrome) var(--lw-console-sidebar-width), var(--lw-color-surface-container-lowest) var(--lw-console-sidebar-width)); color: var(--lw-console-ink); font: 14px/1.5 var(--lw-font-sans); -webkit-font-smoothing: antialiased; }
.lw-console-scrim { display: none; }
.lw-console-main { display: flex; flex-direction: column; min-width: 0; background: var(--lw-color-surface-container-lowest); }
.lw-console-header { position: sticky; top: 0; z-index: 20; display: flex; gap: 12px; align-items: center; height: 64px; padding: 0 24px; background: var(--lw-color-surface-container-lowest); border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-console-crumbs { display: flex; gap: 6px; align-items: center; flex: 1; min-width: 0; font-size: 14px; color: var(--lw-color-on-surface-variant); }
.lw-console-crumbs span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-crumbs [aria-current="page"] { color: var(--lw-color-on-surface); font-weight: 500; }
.lw-console-tools { display: flex; gap: 8px; align-items: center; flex: none; }
.lw-console-header-items { display: flex; gap: 8px; align-items: center; }
.lw-console-header-item { display: inline-flex; align-items: center; }
.lw-console-environment { display: inline-flex; gap: 8px; align-items: center; }
.lw-console-version { ${SR_ONLY} }
.lw-console-icon-button { display: inline-grid; place-items: center; width: 36px; height: 36px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-color-on-surface-variant); cursor: pointer; }
.lw-console-menu { display: none; }
.lw-console-icon-button:hover { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-icon-button:focus-visible, .lw-console-theme button:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-theme { display: inline-flex; padding: 2px; gap: 2px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); }
.lw-console-theme button { display: inline-grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: calc(var(--lw-radius-sm) - 3px); background: transparent; color: var(--lw-color-on-surface-variant); cursor: pointer; }
.lw-console-theme button[aria-pressed="true"] { background: var(--lw-color-surface-container-high); color: var(--lw-color-on-surface); }
.lw-console-theme button:not([aria-pressed="true"]):hover { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-icon-button:active, .lw-console-theme button:active { background: var(--lw-color-surface-container-high); color: var(--lw-color-on-surface); transform: translateY(1px); }
.lw-console-icon-button, .lw-console-theme button { transition: ${PRESS_TRANSITION}; }
@media (prefers-reduced-motion: reduce) {
  .lw-console-icon-button, .lw-console-theme button { transition: none; }
  .lw-console-icon-button:active, .lw-console-theme button:active { transform: none; }
}
.lw-console-title { margin: 0; font-size: 28px; line-height: 34px; font-weight: 500; letter-spacing: -.01em; text-wrap: balance; }
.lw-console-title-row { width: 100%; }
.lw-console-page-actions { display: contents; }
.lw-console-page { padding: 28px 32px 48px; display: flex; flex-direction: column; gap: 20px; min-width: 0; }
.lw-console-page .lw-console-page { padding: 0; }
.lw-console-page > *, .lw-console-page .lw-card { min-width: 0; max-width: 100%; }
.lw-console-banner { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 8px 24px; background: var(--lw-color-info-container); color: var(--lw-color-on-info-container); }
.lw-console-impersonation { background: var(--lw-color-danger-container); color: var(--lw-color-on-danger-container); }
.lw-console-icon { flex: none; }
.lw-console-crash { width: min(560px, 100%); margin: 24px auto; }
.lw-console-crash-message { width: 100%; margin: 0; padding: 12px; overflow-wrap: anywhere; white-space: pre-wrap; text-align: left; border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-low); color: var(--lw-color-error); font: 12px/1.5 var(--lw-font-mono); }
@media (max-width: 1024px) {
  .lw-console { grid-template-columns: minmax(0, 1fr); background: var(--lw-color-surface-container-lowest); }
  .lw-console[data-nav="open"] .lw-console-scrim { display: block; position: fixed; inset: 0; z-index: 25; background: var(--lw-scrim); }
  .lw-console-menu { display: inline-grid; margin-left: -8px; }
  .lw-console-header { padding: 0 16px; gap: 8px; height: auto; min-height: 56px; flex-wrap: wrap; }
  .lw-console-tools { display: contents; }
  .lw-console-header-items { order: 1; flex: 1 0 100%; flex-wrap: wrap; padding: 0 0 8px; }
  .lw-console-crumbs > :not([aria-current="page"]) { display: none; }
  .lw-console-version, .lw-console-theme { display: none; }
  .lw-console-page { padding: 20px 16px 40px; gap: 16px; }
  .lw-console-title { font-size: 22px; }
}
.lw-console-header-counters { display: inline-flex; gap: 16px; align-items: center; }
.lw-console-header-counters:empty { display: none; }
.lw-console-header-counter { display: inline-flex; gap: 4px; align-items: center; font: 600 13px/1 var(--lw-font-sans); font-variant-numeric: tabular-nums; color: var(--lw-console-ink); }
.lw-console-last-update { font-size: 12px; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lw-console-env-pill { height: 22px; padding: 0 10px; text-transform: uppercase; letter-spacing: .02em; font-weight: 600; }
.lw-console-env-pill.lw-badge--warning { background: var(--lw-color-warning); color: var(--lw-color-on-warning); }
.lw-console-env-pill.lw-badge--error { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
@media (max-width: 1024px) {
  .lw-console-last-update, .lw-console-header-counters { display: none; }
}
`;
