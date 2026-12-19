// The layout CSS of the console shell and kit. It reads the `--lw-*` variables of the theme CSS
// (`lw theme build`), so the console follows the brand colours in light and dark. Load the theme
// CSS first, then this text (for example in a <style> tag or a CSS file of the app). The sidebar
// is dark chrome in both modes, so its greys are fixed values; its accent mixes the brand primary.
// The console owns the document, so the text also sets the margin, ground and font of `body`.
import { BAR_LIST_CSS } from './bar-list-css.mts';
import { PAGE_KIT_CSS } from './page-kit-css.mts';
import { PAGE_PARTS_CSS } from './page-parts-css.mts';
import { REALTIME_CSS } from './realtime-css.mts';
import { WIDGET_CSS } from './widget-css.mts';
import { WORLD_MAP_CSS } from './world-map-css.mts';

const SEARCH_GLYPH =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238a8a8a' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M21 21l-5-5'/%3E%3C/svg%3E\")";
const SR_ONLY = 'position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;';
const SHADOW_XS = '0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent)';
// The transition of the hover and press feedback of a console button, the same as the kit buttons.
const PRESS_TRANSITION = 'background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, color 120ms ease, transform 120ms ease';

export const CONSOLE_CSS = `
html, body { margin: 0; }
:root { --lw-console-ink: light-dark(#0a0a0a, var(--lw-color-on-surface)); }
body { background: var(--lw-color-surface-container-lowest); color: var(--lw-console-ink); font: 14px/1.5 var(--lw-font-sans); -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
.lw-console, .lw-console *, .lw-console *::before, .lw-console *::after, .lw-console-screen, .lw-console-screen * { box-sizing: border-box; }
.lw-console { --lw-console-chrome: #0f0f0f; --lw-console-chrome-text: #d4d4d4; --lw-console-chrome-muted: #8f8f8f; --lw-console-chrome-hover: #1b1b1b; --lw-console-chrome-active: #242424; --lw-console-chrome-line: #222222; --lw-console-chrome-accent: color-mix(in srgb, var(--lw-color-primary) 72%, #ffffff); --lw-console-chrome-lit: #1a1a1a; --lw-console-line: color-mix(in srgb, var(--lw-color-outline-variant) 70%, transparent); --lw-console-hover: color-mix(in srgb, var(--lw-color-on-surface) 4%, transparent); }
.lw-console { --lw-console-input-line: light-dark(#878787, var(--lw-color-outline)); --lw-console-head-text: light-dark(#595959, var(--lw-color-on-surface-variant)); --lw-console-radius: 12px; --lw-console-card-radius: 20px; --lw-console-card-shadow: 0 1px 3px rgba(0, 0, 0, .1), 0 1px 2px -1px rgba(0, 0, 0, .1); --lw-console-row: 48px; }
.lw-console { --lw-console-sidebar-width: 256px; display: grid; grid-template-columns: var(--lw-console-sidebar-width) minmax(0, 1fr); min-height: 100vh; background: linear-gradient(to right, var(--lw-console-chrome) var(--lw-console-sidebar-width), var(--lw-color-surface-container-lowest) var(--lw-console-sidebar-width)); color: var(--lw-console-ink); font: 14px/1.5 var(--lw-font-sans); -webkit-font-smoothing: antialiased; }
.lw-console-sidebar { position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; background: var(--lw-console-chrome); color: var(--lw-console-chrome-text); overflow: hidden; z-index: 30; }
.lw-console-brand { display: flex; gap: 10px; align-items: center; height: 64px; padding: 0 16px; font-size: 16px; font-weight: 600; color: #ffffff; border-bottom: 1px solid var(--lw-console-chrome-line); flex: none; }
.lw-console-brand-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-brand-name :is(img, svg) { margin-inline-end: 10px; vertical-align: middle; }
.lw-console-mark[data-logo="true"] { background: none; border-radius: var(--lw-radius-md); object-fit: contain; }
.lw-console-mark { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: var(--lw-radius-full); background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); font-size: 14px; font-weight: 600; flex: none; }
.lw-console-rail-button, .lw-console-operator .lw-console-icon-button { display: inline-grid; place-items: center; width: 32px; height: 32px; margin-left: auto; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-console-chrome-muted); cursor: pointer; flex: none; }
.lw-console-rail-button:hover, .lw-console-operator .lw-console-icon-button:hover { background: var(--lw-console-chrome-hover); color: #ffffff; }
.lw-console-rail-button:focus-visible, .lw-console-operator .lw-console-icon-button:focus-visible, .lw-console-nav-group:focus-visible { outline: 2px solid var(--lw-console-chrome-accent); outline-offset: -2px; box-shadow: none; }
.lw-console-nav { flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #333333 transparent; padding: 8px 12px 16px; }
.lw-console-nav h2 { margin: 20px 0 4px; font-size: 12px; font-weight: 500; }
.lw-console-nav-group { all: unset; box-sizing: border-box; display: block; width: 100%; padding: 4px 12px; border-radius: 8px; text-transform: uppercase; letter-spacing: .06em; color: var(--lw-console-chrome-muted); cursor: pointer; }
.lw-console-nav-group:hover { color: var(--lw-console-chrome-text); }
.lw-console-nav ul:not(.lw-menu__list) { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.lw-console-nav ul[hidden] { display: none; }
.lw-console-nav a, .lw-console-nav-parent { display: flex; gap: 12px; align-items: center; width: 100%; min-height: 36px; padding: 8px 12px; border: 0; border-radius: var(--lw-console-radius); background: transparent; color: inherit; font: 500 14px/20px var(--lw-font-sans); text-align: left; text-decoration: none; cursor: pointer; }
.lw-console-nav a:hover, .lw-console-nav-parent:hover { background: var(--lw-console-chrome-hover); color: #ffffff; }
.lw-console-nav a[aria-current="page"], .lw-console-nav-parent[data-active="true"] { background: var(--lw-console-chrome-lit); color: var(--lw-console-chrome-accent); }
.lw-console-nav a[aria-current="page"] .lw-console-icon, .lw-console-nav-parent[data-active="true"] .lw-console-icon { color: var(--lw-console-chrome-accent); }
.lw-console-nav a:focus-visible, .lw-console-nav-parent:focus-visible { outline: 2px solid var(--lw-console-chrome-accent); outline-offset: -2px; }
.lw-console-nav-children { margin-top: 2px; }
.lw-console-nav ul.lw-console-nav-children { gap: 2px; }
.lw-console-nav-children a { min-height: 32px; padding: 6px 12px 6px 44px; font-weight: 400; }
.lw-console-nav-children a[aria-current="page"] { font-weight: 500; }
.lw-console-nav-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-nav-icon { position: relative; display: inline-grid; flex: none; }
.lw-console-nav-dot { position: absolute; top: -3px; right: -3px; width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: var(--lw-color-warning); box-shadow: 0 0 0 2px var(--lw-console-chrome); }
.lw-console-nav-chevron { display: inline-grid; flex: none; color: var(--lw-console-chrome-muted); transition: transform .2s ease-out; }
.lw-console-nav-parent[aria-expanded="true"] .lw-console-nav-chevron { transform: rotate(90deg); }
.lw-console-nav-badge { display: inline-grid; place-items: center; flex: none; min-width: 24px; height: 24px; padding: 0 6px; border-radius: var(--lw-radius-full); background: var(--lw-color-warning); color: var(--lw-color-on-warning); font: 600 12px/1 var(--lw-font-sans); font-variant-numeric: tabular-nums; }
.lw-console-nav-rail-parent .lw-menu { display: block; }
.lw-console-nav-rail-parent .lw-menu__trigger { display: grid; place-items: center; width: 40px; height: 36px; margin: 0 auto; padding: 0; border: 0; border-radius: var(--lw-console-radius); background: transparent; color: inherit; }
.lw-console-nav-rail-parent .lw-menu__trigger:hover, .lw-console-nav-rail-parent .lw-menu__trigger[aria-expanded="true"] { background: var(--lw-console-chrome-hover); color: #ffffff; }
.lw-console-nav-rail-parent[data-active="true"] .lw-menu__trigger { background: var(--lw-console-chrome-lit); color: var(--lw-console-chrome-accent); }
.lw-console-nav-rail-parent .lw-menu__trigger:focus-visible { outline: 2px solid var(--lw-console-chrome-accent); outline-offset: -2px; box-shadow: none; }
.lw-console-nav-rail-parent .lw-menu__list { position: fixed; top: var(--lw-console-pop-top); left: 72px; }
.lw-console-nav-menu-line { display: flex; gap: 12px; align-items: center; justify-content: space-between; }
.lw-console-nav-menu-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-nav-menu-line[aria-current="page"] { color: var(--lw-color-primary); font-weight: 500; }
.lw-console-nav .lw-tooltip { display: flex; }
.lw-console-nav .lw-tooltip__bubble { top: 50%; bottom: auto; left: calc(100% + 8px); transform: translateY(-50%); }
.lw-console-operator { display: flex; gap: 10px; align-items: center; flex: none; padding: 12px 16px; border-top: 1px solid var(--lw-console-chrome-line); }
.lw-console-operator-avatar { flex: none; background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); }
.lw-console-operator-text { display: flex; flex-direction: column; flex: 1; min-width: 0; line-height: 1.3; }
.lw-console-operator-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; color: #ffffff; }
.lw-console-operator-role { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--lw-console-chrome-muted); }
@media (min-width: 1025px) {
  .lw-console[data-rail="true"] { --lw-console-sidebar-width: 64px; }
  .lw-console-sidebar[data-rail="true"] .lw-console-brand { flex-direction: column; justify-content: center; gap: 8px; height: auto; padding: 16px 0 8px; }
  .lw-console-sidebar[data-rail="true"] .lw-console-brand-name { display: none; }
  .lw-console-sidebar[data-rail="true"] .lw-console-rail-button { margin: 0; }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav { overflow-x: hidden; padding: 8px 0 16px; }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav h2 { height: 1px; margin: 12px 16px; overflow: hidden; font-size: 0; background: var(--lw-console-chrome-line); }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav .lw-tooltip__bubble { position: fixed; top: var(--lw-console-pop-middle); left: 72px; }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav a { justify-content: center; width: 40px; margin: 0 auto; padding: 0; }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav-label { ${SR_ONLY} }
  .lw-console-sidebar[data-rail="true"] .lw-console-operator { flex-direction: column; padding: 12px 0; }
  .lw-console-sidebar[data-rail="true"] .lw-console-operator-text { ${SR_ONLY} }
  .lw-console-sidebar[data-rail="true"] .lw-console-operator .lw-console-icon-button { margin: 0; }
}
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
.lw-console-icon-button:active, .lw-console-theme button:active, .lw-console-row-menu .lw-menu__trigger:active { background: var(--lw-color-surface-container-high); color: var(--lw-color-on-surface); transform: translateY(1px); }
.lw-console-rail-button:active, .lw-console-operator .lw-console-icon-button:active { background: var(--lw-console-chrome-active); color: #ffffff; transform: translateY(1px); }
.lw-console-rail-button, .lw-console-icon-button, .lw-console-theme button, .lw-console-row-menu .lw-menu__trigger { transition: ${PRESS_TRANSITION}; }
@media (prefers-reduced-motion: reduce) {
  .lw-console-rail-button, .lw-console-icon-button, .lw-console-theme button, .lw-console-row-menu .lw-menu__trigger { transition: none; }
  .lw-console-icon-button:active, .lw-console-theme button:active, .lw-console-row-menu .lw-menu__trigger:active, .lw-console-rail-button:active, .lw-console-operator .lw-console-icon-button:active { transform: none; }
}
.lw-console-title { margin: 0; font-size: 28px; line-height: 34px; font-weight: 500; letter-spacing: -.01em; text-wrap: balance; }
.lw-console-title-row { width: 100%; }
.lw-console-page-actions { display: contents; }
.lw-console-page { padding: 28px 32px 48px; display: flex; flex-direction: column; gap: 20px; min-width: 0; }
.lw-console-page .lw-console-page { padding: 0; }
.lw-console-page > *, .lw-console-page .lw-card { min-width: 0; max-width: 100%; }
.lw-console-page a:not([class]) { color: var(--lw-color-primary); text-decoration: none; }
.lw-console-page a:not([class]):hover { text-decoration: underline; }
.lw-console-page h2:not([class]) { margin: 8px 0 0; font-size: 18px; font-weight: 600; }
.lw-console-page p:not([class]) { margin: 0; }
.lw-console-page dl:not([class]) { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 24px; margin: 0; }
.lw-console-page dl:not([class]) dt { color: var(--lw-color-on-surface-variant); }
.lw-console-page dl:not([class]) dd { margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.lw-console-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; align-items: center; }
.lw-console-banner { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 8px 24px; background: var(--lw-color-info-container); color: var(--lw-color-on-info-container); }
.lw-console { --lw-console-chart-1: var(--lw-color-primary); --lw-console-chart-2: var(--lw-color-tertiary); --lw-console-chart-3: var(--lw-color-secondary); --lw-console-chart-4: var(--lw-color-error); --lw-console-chart-5: var(--lw-color-outline); --lw-console-chart-6: var(--lw-color-on-surface-variant); }
.lw-console-chart { margin: 0; display: flex; flex-direction: column; gap: 8px; }
.lw-console-chart-plot { position: relative; padding: 16px 0 20px 48px; }
.lw-console-chart-plot svg { width: 100%; height: 100%; overflow: visible; }
.lw-console-chart-axis { position: absolute; font-size: 11px; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-console-chart-top { top: 8px; left: 0; }
.lw-console-chart-bottom { bottom: 16px; left: 0; }
.lw-console-chart-first { bottom: 0; left: 48px; }
.lw-console-chart-last { bottom: 0; right: 0; }
.lw-console-chart-note { display: grid; place-items: center; height: 100%; color: var(--lw-color-on-surface-variant); }
.lw-console-legend { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; margin: 0; padding: 0; font-size: 12px; }
.lw-console-legend button, .lw-console-legend span { display: inline-flex; gap: 6px; align-items: center; }
.lw-console-legend button { all: unset; display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
.lw-console-legend button[aria-pressed="false"] { opacity: .45; text-decoration: line-through; }
.lw-console-legend button:focus-visible { box-shadow: var(--lw-focus-ring); }
.lw-console-swatch { width: 10px; height: 10px; border-radius: 2px; }
.lw-console-compare { display: inline-flex; gap: 2px; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.lw-console-compare[data-good="true"] { color: var(--lw-color-success); }
.lw-console-compare[data-good="false"] { color: var(--lw-color-danger); }
.lw-console-stat-strip { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.lw-console-counters .lw-console-stat-strip { gap: 0; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); overflow: hidden; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); box-shadow: ${SHADOW_XS}; }
.lw-console-counters .lw-stat-card { margin: -1px 0 0 -1px; padding: 14px 20px; border: 0; border-top: 1px solid var(--lw-color-outline-variant); border-left: 1px solid var(--lw-color-outline-variant); border-radius: 0; box-shadow: none; row-gap: 4px; }
.lw-console-counters .lw-stat-card__label { font-size: 12px; }
.lw-console-counters .lw-stat-card__value { font-size: 20px; font-weight: 600; }
.lw-console-range { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
.lw-console-range[data-variant="ghost"] { gap: 4px; align-items: center; }
.lw-console-range-field { position: relative; display: inline-flex; align-items: center; }
.lw-console-range-field > .lw-console-icon { position: absolute; left: 10px; z-index: 1; color: var(--lw-color-on-surface-variant); pointer-events: none; }
.lw-console-range[data-variant="ghost"] .lw-select__label { ${SR_ONLY} }
.lw-console-range[data-variant="ghost"] .lw-select__field { height: 32px; padding-left: 32px; border-color: transparent; background-color: transparent; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-console-range[data-variant="ghost"] .lw-select__field:hover { background-color: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-chart[data-kind="funnel"] .lw-console-chart-plot { padding: 0; }
.lw-console-funnel-steps { display: grid; gap: 4px; list-style: none; margin: 0; padding: 0; font-size: 12px; }
.lw-console-funnel-steps li { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lw-console-funnel-label { color: var(--lw-color-on-surface-variant); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-funnel-count { display: inline-flex; gap: 6px; align-items: baseline; font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.lw-console-funnel-share, .lw-console-funnel-hint { color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-console-funnel-error, .lw-console-counters-error { display: flex; gap: 12px; align-items: center; color: var(--lw-color-danger); }
.lw-console-counters { display: flex; flex-direction: column; gap: 12px; }
.lw-console-counters > .lw-console-range { justify-content: flex-end; }
.lw-console-impersonation { background: var(--lw-color-danger-container); color: var(--lw-color-on-danger-container); }
.lw-console-grid { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-card-radius); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-console-card-shadow); }
.lw-console-grid > :first-child { border-top-left-radius: inherit; border-top-right-radius: inherit; }
.lw-console-grid-toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 8px 12px; border-bottom: 1px solid var(--lw-color-outline-variant); background: var(--lw-color-surface-container-low); }
.lw-console-filter { position: relative; min-width: 0; }
.lw-console-filter .lw-input__label, .lw-console-filter .lw-select__label { ${SR_ONLY} }
.lw-console-filter .lw-select__field { min-width: 160px; }
.lw-console-filter-search .lw-input__field { width: 256px; max-width: 100%; padding-left: 34px; background-image: ${SEARCH_GLYPH}; background-repeat: no-repeat; background-position: 11px 50%; background-size: 16px 16px; }
.lw-console-grid-tools { margin-left: auto; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.lw-console-grid-menu { position: relative; }
.lw-console-grid-columns { position: absolute; top: calc(100% + 6px); right: 0; z-index: 40; display: grid; gap: 2px; width: max-content; min-width: 280px; max-height: min(420px, 70vh); overflow: auto; margin: 0; padding: 6px; list-style: none; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-shadow-3); }
.lw-console-grid-columns li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto 76px; gap: 4px; align-items: center; padding: 2px 4px; border-radius: calc(var(--lw-radius-sm) - 2px); }
.lw-console-grid-columns li:hover { background: var(--lw-console-hover); }
.lw-console-grid-columns li:last-child:has(> .lw-button:only-child) { grid-template-columns: minmax(0, 1fr); border-top: 1px solid var(--lw-color-outline-variant); border-radius: 0; margin-top: 4px; padding-top: 6px; }
.lw-console-grid-columns .lw-button--sm { height: 28px; padding: 0 8px; }
.lw-console-grid-width .lw-input__label { ${SR_ONLY} }
.lw-console-grid-width .lw-input__field { width: 76px; height: 28px; padding: 0 8px; }
.lw-console-board-edit li { display: flex; gap: 8px; align-items: center; }
.lw-console-grid-error { margin: 12px 16px 0; }
.lw-console-scroll { position: relative; overflow-x: auto; scrollbar-width: thin; scrollbar-color: var(--lw-color-outline-variant) transparent; }
.lw-console-scroll::-webkit-scrollbar { height: 8px; }
.lw-console-scroll::-webkit-scrollbar-thumb { background: var(--lw-color-outline-variant); border-radius: 4px; }
.lw-console-table, .lw-console-page table:not([class]) { width: 100%; border-collapse: separate; border-spacing: 0; font-variant-numeric: tabular-nums; }
.lw-console-table th, .lw-console-table td, .lw-console-page table:not([class]) th, .lw-console-page table:not([class]) td { text-align: left; padding: 10px 16px; border-bottom: 1px solid var(--lw-console-line); vertical-align: middle; }
.lw-console-table td, .lw-console-page table:not([class]) td { height: var(--lw-console-row); }
.lw-console-table th, .lw-console-page table:not([class]) th { height: var(--lw-console-row); padding-top: 0; padding-bottom: 0; font-size: 12px; font-weight: 600; color: var(--lw-console-head-text); background: transparent; border-bottom-color: var(--lw-color-outline-variant); white-space: nowrap; }
.lw-console-table tbody tr:last-child td, .lw-console-page table:not([class]) tbody tr:last-child td { border-bottom: 0; }
.lw-console-table tbody tr:hover td, .lw-console-page table:not([class]) tbody tr:hover td { background: var(--lw-console-hover); }
.lw-console-page > .lw-console-table, .lw-console-page > section > .lw-console-table, .lw-console-page table:not([class]) { overflow: hidden; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); }
.lw-console-table th { position: relative; }
.lw-console-table td { overflow: hidden; text-overflow: ellipsis; }
.lw-console-th-label { display: inline-block; white-space: nowrap; }
.lw-console-grid .lw-console-table td { white-space: nowrap; }
.lw-console-grid .lw-console-table td:has(> .lw-console-cut), .lw-console-grid .lw-console-table td:has(> .lw-console-lines) { overflow: visible; }
.lw-console-grid .lw-console-table td:not(.lw-console-row-actions) > :is(div, p) { overflow: hidden; text-overflow: ellipsis; }
.lw-tooltip.lw-console-cut { display: flex; min-width: 0; max-width: 100%; vertical-align: middle; }
.lw-console-cut-text { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-cut .lw-tooltip__bubble { left: 0; transform: none; width: max-content; max-width: min(480px, 80vw); white-space: normal; overflow-wrap: anywhere; }
.lw-console-table tbody tr:nth-child(-n+2) .lw-console-cut .lw-tooltip__bubble { top: calc(100% + 6px); bottom: auto; }
.lw-console-lines { display: flex; flex-direction: column; min-width: 0; max-width: 100%; line-height: 1.35; }
.lw-console-lines > .lw-console-cut + .lw-console-cut { font-size: 12px; color: var(--lw-color-on-surface-variant); }
.lw-console-table tbody[data-stale="true"] { opacity: .6; transition: opacity .15s ease; }
.lw-console-grid-progress { position: absolute; top: 38px; left: 0; right: 0; z-index: 2; height: 2px; overflow: hidden; background: color-mix(in srgb, var(--lw-color-primary) 20%, transparent); }
.lw-console-grid-progress::after { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 30%; background: var(--lw-color-primary); animation: lw-console-progress 1.1s ease-in-out infinite; }
@keyframes lw-console-progress { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
.lw-console-table .lw-console-select { padding: 0 12px; }
.lw-console-table .lw-console-row-actions { padding: 0 8px; text-align: right; overflow: visible; }
.lw-console-row-menu .lw-menu__trigger { display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-color-on-surface-variant); cursor: pointer; }
.lw-console-row-menu .lw-menu__trigger:hover, .lw-console-row-menu .lw-menu__trigger[aria-expanded="true"] { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-row-menu .lw-menu__trigger:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-row-menu .lw-menu__list { left: auto; right: 0; text-align: left; }
.lw-console-table tbody:has(> tr:nth-child(4)) > tr:nth-last-child(-n+2) .lw-console-row-menu .lw-menu__list { top: auto; bottom: calc(100% + 4px); }
.lw-console-scroll:has(tbody > tr:nth-child(-n+3):nth-last-child(-n+3) .lw-console-row-menu .lw-menu__list:not([hidden])) { padding-bottom: 160px; }
.lw-console-menu-danger { color: var(--lw-color-danger); }
.lw-console-sr-only { ${SR_ONLY} }
.lw-console-grid-bulk { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 13px; }
.lw-console-page-size { display: inline-flex; gap: 8px; align-items: center; margin-left: auto; }
.lw-console-page-size + .lw-console-pager-steps { margin-left: 0; }
.lw-console-page-size .lw-select__label { font-size: 13px; font-weight: 400; color: var(--lw-color-on-surface-variant); white-space: nowrap; }
.lw-console-page-size .lw-select__field { height: 32px; min-width: 76px; font-size: 13px; }
.lw-console-filter-fold-trigger { display: inline-flex; gap: 6px; align-items: center; }
.lw-console-filter-dot { width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: var(--lw-color-primary); }
.lw-console-filter-fold-body { display: grid; gap: 12px; min-width: min(280px, 80vw); }
.lw-console-filter-fold-body .lw-console-filter-search .lw-input__field { width: 100%; }
.lw-console-table td[data-kind="date"], .lw-console-table td[data-kind="datetime"], .lw-console-table td[data-kind="relative"], .lw-console-table td[data-kind="id"], .lw-console-table td[data-kind="number"], .lw-console-table td[data-kind="money"], .lw-console-table td[data-kind="percent"], .lw-console-table td[data-kind="status"] { white-space: nowrap; }
.lw-console-resize { position: absolute; top: 0; right: 0; bottom: 0; width: 6px; cursor: col-resize; touch-action: none; }
.lw-console-resize:hover { background: var(--lw-color-outline-variant); }
.lw-console-cell-end, .lw-console-num { text-align: right; font-variant-numeric: tabular-nums; }
.lw-console-table th.lw-console-cell-end, .lw-console-page th.lw-console-num { text-align: right; }
.lw-console-cell-blank { color: var(--lw-color-on-surface-variant); }
.lw-console-cell-id, .lw-console-cell-json { font-family: var(--lw-font-mono); font-size: 12px; }
.lw-console-cell-copy { display: inline-flex; gap: 8px; align-items: center; }
.lw-console-sort { all: unset; cursor: pointer; }
.lw-console-sort:hover { color: var(--lw-color-on-surface); }
.lw-console-sort:focus-visible { outline: none; border-radius: 4px; box-shadow: var(--lw-focus-ring); }
.lw-console-row-link { cursor: pointer; }
.lw-console-pager { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; justify-content: space-between; min-height: 52px; padding: 8px 16px; border-top: 1px solid var(--lw-color-outline-variant); font-size: 13px; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-console-pager-steps { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-left: auto; }
.lw-console-pager-step { padding: 0 8px; }
.lw-console-pager-step:not(:has(span)) { width: 32px; padding: 0; }
.lw-console-pager-text { padding: 0 8px; color: var(--lw-color-on-surface); }
.lw-console-pager .lw-pager__item { height: 32px; }
.lw-console-empty { padding: 32px 16px; text-align: center; color: var(--lw-color-on-surface-variant); }
.lw-console-grid-error, .lw-console-form-error { color: var(--lw-color-error); }
.lw-console-form { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); gap: 16px; align-items: end; max-width: 640px; }
.lw-card .lw-console-form, .lw-dialog .lw-console-form, .lw-sheet .lw-console-form { max-width: none; }
.lw-console-form > .lw-console-textarea, .lw-console-form > .lw-textarea, .lw-console-form > fieldset, .lw-console-form > .lw-alert, .lw-console-form > .lw-console-actions, .lw-console-form > .lw-console-form-error, .lw-console-form > .lw-toggle, .lw-console-form > .lw-checkbox, .lw-console-form > .lw-radio-group, .lw-console-form > p, .lw-console-form > .lw-console-leaves { grid-column: 1 / -1; }
.lw-console-textarea { display: grid; gap: 4px; font-weight: 500; }
.lw-console-textarea textarea, .lw-console-page textarea:not([class]) { box-sizing: border-box; width: 100%; min-height: 120px; padding: 8px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); font: 400 13px/1.5 var(--lw-font-mono); resize: vertical; }
.lw-console-textarea textarea:focus-visible, .lw-console-page textarea:not([class]):focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-leaf-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
.lw-console-leaves { display: flex; flex-wrap: wrap; align-content: flex-start; gap: 8px 20px; min-width: 0; margin: 0; padding: 10px 14px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); }
.lw-console-chip-remove { display: inline-grid; place-items: center; width: 16px; height: 16px; margin: 0 -4px 0 2px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: inherit; font: 14px/1 var(--lw-font-sans); opacity: .7; cursor: pointer; }
.lw-console-chip-remove:hover { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); }
.lw-console-chip-remove:active { opacity: 1; background: color-mix(in srgb, currentColor 24%, transparent); }
.lw-console-chip-remove:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-table td .lw-badge + .lw-badge { margin-left: 6px; }
.lw-console-leaves legend { padding: 0 6px; font-size: 12px; font-weight: 600; color: var(--lw-color-on-surface-variant); }
.lw-console-role-list { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; margin: 0; padding: 0; }
.lw-console-role-list li { display: inline-flex; gap: 6px; align-items: center; }
.lw-console-stack { display: grid; gap: 12px; }
.lw-console-json { margin: 0; font-family: var(--lw-font-mono); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--lw-color-surface-container-low); padding: 12px; border-radius: var(--lw-radius-sm); }
.lw-console-board { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.lw-console-board-edit { display: grid; gap: 4px; margin: 0; padding: 12px; list-style: none; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); }
.lw-console-board-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
.lw-console-widget { display: flex; flex-direction: column; min-width: 0; }
.lw-console-widget > * { flex: 1; }
.lw-console-span-2 { grid-column: span 2; }
.lw-console-span-3 { grid-column: span 3; }
.lw-console-stat { margin: 0; font-size: 32px; font-weight: 700; letter-spacing: -.01em; line-height: 1.2; font-variant-numeric: tabular-nums; }
.lw-console-icon { flex: none; }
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
.lw-console-screen { display: flex; justify-content: center; align-items: flex-start; min-height: 100vh; padding: max(48px, 12vh) 24px 48px; background: var(--lw-color-surface-container-low); color: var(--lw-color-on-surface); font: 14px/1.5 var(--lw-font-sans); -webkit-font-smoothing: antialiased; }
.lw-console-screen-column { display: flex; flex-direction: column; gap: 24px; width: min(400px, 100%); }
.lw-console-screen-brand { display: flex; gap: 10px; align-items: center; justify-content: center; font-size: 18px; font-weight: 600; }
.lw-console-screen-brand .lw-console-mark { width: 40px; height: 40px; border-radius: var(--lw-radius-md); background: var(--lw-color-primary); color: var(--lw-color-on-primary); font-size: 17px; }
.lw-console-screen-brand .lw-console-mark[data-logo="true"] { background: none; }
.lw-console-screen-card { display: flex; flex-direction: column; gap: 20px; padding: 32px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-lg); background: var(--lw-color-surface-container-lowest); box-shadow: 0 1px 3px color-mix(in srgb, var(--lw-color-shadow) 8%, transparent); }
.lw-console-screen-head { display: grid; gap: 6px; }
.lw-console-screen-title { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.3; letter-spacing: -.01em; }
.lw-console-screen-text { margin: 0; color: var(--lw-color-on-surface-variant); }
.lw-console-screen-form { display: flex; flex-direction: column; gap: 16px; }
.lw-console-screen-form > .lw-button { width: 100%; height: 40px; margin-top: 4px; }
.lw-console-screen-links { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.lw-console-screen-code .lw-input__field { height: 44px; font: 500 18px/1 var(--lw-font-mono); letter-spacing: .3em; text-align: center; }
.lw-console-screen-message { align-items: center; gap: 12px; text-align: center; }
.lw-console-screen-icon { display: inline-grid; place-items: center; width: 48px; height: 48px; border-radius: var(--lw-radius-md); background: color-mix(in srgb, var(--lw-color-primary) 10%, transparent); color: var(--lw-color-primary); }
.lw-console-screen-message[role="alert"] .lw-console-screen-icon { background: color-mix(in srgb, var(--lw-color-danger) 10%, transparent); color: var(--lw-color-danger); }
.lw-console-screen-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: center; margin-top: 8px; }
.lw-console-screen-loading { display: flex; flex-direction: column; gap: 12px; align-items: center; padding: 24px; }
.lw-console-crash { width: min(560px, 100%); margin: 24px auto; }
.lw-console-crash-message { width: 100%; margin: 0; padding: 12px; overflow-wrap: anywhere; white-space: pre-wrap; text-align: left; border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-low); color: var(--lw-color-error); font: 12px/1.5 var(--lw-font-mono); }
@media (max-width: 1024px) {
  .lw-console { grid-template-columns: minmax(0, 1fr); background: var(--lw-color-surface-container-lowest); }
  .lw-console-sidebar { position: fixed; inset: 0 auto 0 0; width: min(288px, 85vw); height: auto; transform: translateX(-100%); transition: transform .2s ease; }
  .lw-console[data-nav="open"] .lw-console-sidebar { transform: none; box-shadow: var(--lw-shadow-3); }
  .lw-console[data-nav="open"] .lw-console-scrim { display: block; position: fixed; inset: 0; z-index: 25; background: var(--lw-scrim); }
  .lw-console-menu { display: inline-grid; margin-left: -8px; }
  .lw-console-rail-button { display: none; }
  .lw-console-header { padding: 0 16px; gap: 8px; height: auto; min-height: 56px; flex-wrap: wrap; }
  .lw-console-tools { display: contents; }
  .lw-console-header-items { order: 1; flex: 1 0 100%; flex-wrap: wrap; padding: 0 0 8px; }
  .lw-console-crumbs > :not([aria-current="page"]) { display: none; }
  .lw-console-version, .lw-console-theme { display: none; }
  .lw-console-page { padding: 20px 16px 40px; gap: 16px; }
  .lw-console-title { font-size: 22px; }
  .lw-console-board-grid { grid-template-columns: minmax(0, 1fr); }
  .lw-console-span-2, .lw-console-span-3 { grid-column: auto; }
  .lw-console-page table:not(.lw-console-scroll > table) { display: block; position: relative; overflow-x: auto; }
  .lw-console-page th, .lw-console-page td { white-space: nowrap; }
  .lw-console-grid-toolbar { padding: 12px; }
  .lw-console-filter, .lw-console-filter-search .lw-input__field { flex: 1 1 160px; width: 100%; }
  .lw-console-pager { padding: 8px 12px; }
}
@media (max-width: 480px) {
  .lw-console-screen { padding: 40px 16px; }
  .lw-console-screen-card { padding: 24px 20px; }
}
@media (prefers-reduced-motion: reduce) { .lw-console-sidebar, .lw-console-nav-chevron { transition: none; } .lw-console-grid-progress::after { width: 100%; animation: none; } .lw-console-table tbody[data-stale="true"] { transition: none; } }
${BAR_LIST_CSS}${WIDGET_CSS}${WORLD_MAP_CSS}${REALTIME_CSS}${PAGE_KIT_CSS}${PAGE_PARTS_CSS}`;
