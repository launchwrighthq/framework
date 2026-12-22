// The CSS of the row menu, a kit menu behind an icon trigger. A widget uses it too.
import { PRESS_TRANSITION } from './press-css.mts';

export const ROW_MENU_CSS = `
.lw-console-row-menu .lw-menu__trigger:active { background: var(--lw-color-surface-container-high); color: var(--lw-color-on-surface); transform: translateY(1px); }
.lw-console-row-menu .lw-menu__trigger { transition: ${PRESS_TRANSITION}; }
@media (prefers-reduced-motion: reduce) {
  .lw-console-row-menu .lw-menu__trigger { transition: none; }
  .lw-console-row-menu .lw-menu__trigger:active { transform: none; }
}
.lw-console-row-menu .lw-menu__trigger { display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-color-on-surface-variant); cursor: pointer; }
.lw-console-row-menu .lw-menu__trigger:hover, .lw-console-row-menu .lw-menu__trigger[aria-expanded="true"] { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-row-menu .lw-menu__trigger:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-row-menu .lw-menu__list { text-align: left; }
.lw-console-menu-danger { color: var(--lw-color-danger); }
`;
