// The CSS of the sidebar: the brand row, the nav, the operator footer, the rail mode and the drawer
// under 1024 px. Each colour is a `--lw-sidebar-*` variable of the theme CSS. A theme file from an
// older build has none, so each variable falls back to the default of `ui`.
import { SIDEBAR_COLORS, type SidebarRole } from '@launchwrighthq/ui/react';
import { PRESS_TRANSITION } from './press-css.mts';
import { SR_ONLY } from './sr-only-css.mts';

/** The console variable of each sidebar role. The rules below and an app that sets its own colours read these. */
const CHROME: Readonly<Record<SidebarRole, string>> = {
  background: '--lw-console-chrome',
  foreground: '--lw-console-chrome-text',
  strong: '--lw-console-chrome-strong',
  muted: '--lw-console-chrome-muted',
  border: '--lw-console-chrome-line',
  hover: '--lw-console-chrome-hover',
  active: '--lw-console-chrome-lit',
  pressed: '--lw-console-chrome-active',
  accent: '--lw-console-chrome-accent',
  scrollbar: '--lw-console-chrome-scrollbar',
};

/** The default of a role, with the variables that it names itself read from the console. */
const fallback = (role: SidebarRole): string => SIDEBAR_COLORS[role].replace('--lw-sidebar-strong', CHROME.strong);
const chromeLines = (Object.keys(CHROME) as SidebarRole[]).map((role) => `${CHROME[role]}: var(--lw-sidebar-${role}, ${fallback(role)});`).join(' ');

export const SIDEBAR_CSS = `
.lw-console { ${chromeLines} }
.lw-console-sidebar { position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; background: var(--lw-console-chrome); color: var(--lw-console-chrome-text); overflow: hidden; z-index: 30; }
.lw-console-brand { display: flex; gap: 10px; align-items: center; height: 64px; padding: 0 16px; font-size: 16px; font-weight: 600; color: var(--lw-console-chrome-strong); border-bottom: 1px solid var(--lw-console-chrome-line); flex: none; }
.lw-console-brand-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-brand-name :is(img, svg) { margin-inline-end: 10px; vertical-align: middle; }
.lw-console-mark[data-logo="true"] { background: none; border-radius: var(--lw-radius-md); object-fit: contain; }
.lw-console-mark { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: var(--lw-radius-full); background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); font-size: 14px; font-weight: 600; flex: none; }
.lw-console-rail-button, .lw-console-drawer-close, .lw-console-operator .lw-console-icon-button { display: inline-grid; place-items: center; width: 32px; height: 32px; margin-left: auto; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-console-chrome-muted); cursor: pointer; flex: none; }
.lw-console-drawer-close { width: 40px; height: 40px; margin-right: -8px; }
.lw-console-rail-button:hover, .lw-console-drawer-close:hover, .lw-console-operator .lw-console-icon-button:hover { background: var(--lw-console-chrome-hover); color: var(--lw-console-chrome-strong); }
.lw-console-rail-button:focus-visible, .lw-console-drawer-close:focus-visible, .lw-console-operator .lw-console-icon-button:focus-visible, .lw-console-nav-group:focus-visible { outline: 2px solid var(--lw-console-chrome-accent); outline-offset: -2px; box-shadow: none; }
.lw-console-nav { flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--lw-console-chrome-scrollbar) transparent; padding: 8px 12px 16px; }
.lw-console-nav h2 { margin: 20px 0 4px; font-size: 12px; font-weight: 500; }
.lw-console-nav-group { all: unset; box-sizing: border-box; display: block; width: 100%; padding: 4px 12px; border-radius: 8px; text-transform: uppercase; letter-spacing: .06em; color: var(--lw-console-chrome-muted); cursor: pointer; }
.lw-console-nav-group:hover { color: var(--lw-console-chrome-text); }
.lw-console-nav ul:not(.lw-menu__list) { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.lw-console-nav ul[hidden] { display: none; }
.lw-console-nav a, .lw-console-nav-parent { display: flex; gap: 12px; align-items: center; width: 100%; min-height: 36px; padding: 8px 12px; border: 0; border-radius: var(--lw-console-radius); background: transparent; color: inherit; font: 500 14px/20px var(--lw-font-sans); text-align: left; text-decoration: none; cursor: pointer; }
.lw-console-nav a:hover, .lw-console-nav-parent:hover { background: var(--lw-console-chrome-hover); color: var(--lw-console-chrome-strong); }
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
.lw-console-nav-rail-parent .lw-menu__trigger:hover, .lw-console-nav-rail-parent .lw-menu__trigger[aria-expanded="true"] { background: var(--lw-console-chrome-hover); color: var(--lw-console-chrome-strong); }
.lw-console-nav-rail-parent[data-active="true"] .lw-menu__trigger { background: var(--lw-console-chrome-lit); color: var(--lw-console-chrome-accent); }
.lw-console-nav-rail-parent .lw-menu__trigger:focus-visible { outline: 2px solid var(--lw-console-chrome-accent); outline-offset: -2px; box-shadow: none; }
.lw-console-nav-rail-parent .lw-menu__list { translate: 16px 0; }
.lw-console-nav-menu-line { display: flex; gap: 12px; align-items: center; justify-content: space-between; }
.lw-console-nav-menu-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-nav-menu-line[aria-current="page"] { color: var(--lw-color-primary); font-weight: 500; }
.lw-console-nav .lw-tooltip { display: flex; }
.lw-console-operator { display: flex; gap: 10px; align-items: center; flex: none; padding: 12px 16px; border-top: 1px solid var(--lw-console-chrome-line); }
.lw-console-operator-avatar { flex: none; background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); }
.lw-console-operator-text { display: flex; flex-direction: column; flex: 1; min-width: 0; line-height: 1.3; }
.lw-console-operator-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; color: var(--lw-console-chrome-strong); }
.lw-console-operator-role { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--lw-console-chrome-muted); }
@media (min-width: 1025px) {
  .lw-console[data-rail="true"] { --lw-console-sidebar-width: 64px; }
  .lw-console-sidebar[data-rail="true"] .lw-console-brand { flex-direction: column; justify-content: center; gap: 8px; height: auto; padding: 16px 0 8px; }
  .lw-console-sidebar[data-rail="true"] .lw-console-brand-name { display: none; }
  .lw-console-sidebar[data-rail="true"] .lw-console-rail-button { margin: 0; }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav { overflow-x: hidden; padding: 8px 0 16px; }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav h2 { height: 1px; margin: 12px 16px; overflow: hidden; font-size: 0; background: var(--lw-console-chrome-line); }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav a { justify-content: center; width: 40px; margin: 0 auto; padding: 0; }
  .lw-console-sidebar[data-rail="true"] .lw-console-nav-label { ${SR_ONLY} }
  .lw-console-sidebar[data-rail="true"] .lw-console-operator { flex-direction: column; padding: 12px 0; }
  .lw-console-sidebar[data-rail="true"] .lw-console-operator-text { ${SR_ONLY} }
  .lw-console-sidebar[data-rail="true"] .lw-console-operator .lw-console-icon-button { margin: 0; }
}
.lw-console-rail-button:active, .lw-console-drawer-close:active, .lw-console-operator .lw-console-icon-button:active { background: var(--lw-console-chrome-active); color: var(--lw-console-chrome-strong); transform: translateY(1px); }
.lw-console-rail-button, .lw-console-operator .lw-console-icon-button { transition: ${PRESS_TRANSITION}; }
@media (min-width: 1025px) { .lw-console-drawer-close { display: none; } }
@media (max-width: 1024px) {
  .lw-console-sidebar { position: fixed; inset: 0 auto 0 0; width: min(288px, 85vw); height: auto; transform: translateX(-100%); transition: transform .2s ease; }
  .lw-console[data-nav="open"] .lw-console-sidebar { transform: none; box-shadow: var(--lw-shadow-3); }
  .lw-console-rail-button { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .lw-console-sidebar, .lw-console[data-nav="open"] .lw-console-sidebar, .lw-console-nav-chevron, .lw-console-rail-button, .lw-console-operator .lw-console-icon-button { transition: none; }
  .lw-console-rail-button:active, .lw-console-drawer-close:active, .lw-console-operator .lw-console-icon-button:active { transform: none; }
}
`;
