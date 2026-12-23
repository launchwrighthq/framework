// The rules of the menu.
import { FEEDBACK, FOCUS_RING, HIT, type KitCssPart, layer, outlineControl, outlineStates, RAISED } from './shared.mts';

export const MENU_PART: KitCssPart = {
  name: 'menu',
  components: ['menu'],
  contexts: ['tooltip'],
  css: `.lw-menu__item:focus-visible, .lw-menu__trigger:focus-visible ${FOCUS_RING}
.lw-menu { position: relative; display: inline-block; }
.lw-menu--context { display: block; }
/* The long press opens this menu, not the text selection and the link preview of the phone. */
.lw-menu__area { -webkit-touch-callout: none; }
.lw-menu__list {
  position: fixed;
  inset: auto;
  box-sizing: border-box;
  min-width: 180px;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: ${RAISED};
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  list-style: none;
  z-index: 40;
}
.lw-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  min-height: 32px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--lw-color-on-surface);
  font: 14px/20px var(--lw-font-sans);
  text-align: left;
  cursor: pointer;
  transition: ${FEEDBACK};
}
.lw-menu__item:hover, .lw-menu__item:focus, .lw-menu__item[aria-expanded="true"] { background: ${layer('hover')}; outline: none; }
.lw-menu__item:active:not(:disabled) { background: ${layer('pressed')}; }
.lw-menu__item--danger { color: var(--lw-color-danger); }
.lw-menu__item--danger:hover, .lw-menu__item--danger:focus { background: color-mix(in srgb, var(--lw-color-danger) 10%, transparent); }
.lw-menu__item[aria-disabled="true"] { cursor: not-allowed; }
.lw-menu__item[aria-disabled="true"] > * { opacity: 0.55; }
.lw-menu__icon, .lw-menu__mark, .lw-menu__chevron { display: grid; place-items: center; flex: none; width: 16px; height: 16px; }
.lw-menu__icon svg, .lw-menu__mark svg, .lw-menu__chevron svg { width: 16px; height: 16px; }
.lw-menu__icon { color: var(--lw-color-on-surface-variant); }
.lw-menu__item--danger .lw-menu__icon { color: inherit; }
.lw-menu__dot { width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: currentColor; }
.lw-menu__label { flex: 1; min-width: 0; }
.lw-menu__shortcut { flex: none; margin-left: 16px; color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-menu__chevron { margin-left: 16px; }
.lw-menu__separator { height: 1px; margin: 4px -4px; background: var(--lw-color-outline-variant); }
.lw-menu__group { margin: 0; padding: 0; list-style: none; }
.lw-menu__group-label { padding: 0 8px; color: var(--lw-color-on-surface-variant); font: 500 12px/26px var(--lw-font-sans); }
.lw-menu .lw-tooltip { display: flex; }
@media (pointer: coarse) {
  .lw-menu__item { min-height: ${HIT}; }
  .lw-menu__area { user-select: none; -webkit-user-select: none; }
}
${outlineControl('.lw-menu__trigger')}
${outlineStates(['.lw-menu__trigger'])}
.lw-menu__trigger[aria-expanded="true"] { background: var(--lw-color-surface-container); }
@media (prefers-reduced-motion: reduce) {
  .lw-menu__item, .lw-menu__trigger { transition: none; }
  .lw-menu__trigger:active { transform: none; }
}
`,
};
