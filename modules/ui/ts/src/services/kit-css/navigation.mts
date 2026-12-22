// The rules of the navigation module: tabs and menu.
import { FEEDBACK, FOCUS_RING, type KitCssPart, layer, outlineControl, outlineStates } from './shared.mts';

export const NAVIGATION_PART: KitCssPart = {
  name: 'navigation',
  components: ['tabs', 'menu'],
  contexts: [],
  // The ring comes first: the inset ring of a tab below takes its place.
  css: `.lw-tabs__tab:focus-visible, .lw-tabs__panel:focus-visible, .lw-menu__item:focus-visible, .lw-menu__trigger:focus-visible ${FOCUS_RING}
.lw-tabs { position: relative; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-tabs__list { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-tabs__list::-webkit-scrollbar { display: none; }
.lw-tabs__tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: var(--lw-radius-sm) var(--lw-radius-sm) 0 0;
  background: none;
  color: var(--lw-color-on-surface-variant);
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: ${FEEDBACK};
}
.lw-tabs__tab:hover:not(:disabled) { background: ${layer('hover')}; color: var(--lw-color-on-surface); }
.lw-tabs__tab:active:not(:disabled) { background: ${layer('pressed')}; }
/* The list scrolls, so it clips an outer ring: the ring of a tab sits inside the tab. */
.lw-tabs__tab:focus-visible { box-shadow: inset 0 0 0 1px var(--lw-color-primary), inset 0 0 0 4px color-mix(in srgb, var(--lw-color-primary) 25%, transparent); }
.lw-tabs__tab[aria-selected="true"] { color: var(--lw-color-on-surface); border-bottom-color: var(--lw-color-on-surface); }
.lw-tabs__tab:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-tabs__panel { min-width: 0; padding: 20px 0 0; }
.lw-tabs__panel > * + * { margin-top: 20px; }
.lw-tabs__panel .lw-tabs__tab { height: 32px; font-size: 13px; }
.lw-tabs__scroll {
  display: none;
  position: absolute;
  top: 0;
  z-index: 1;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 36px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--lw-color-on-surface-variant);
  cursor: pointer;
}
.lw-tabs__scroll[data-side="start"] { inset-inline-start: 0; }
.lw-tabs__scroll[data-side="end"] { inset-inline-end: 0; }
.lw-tabs__scroll:hover { color: var(--lw-color-on-surface); }
.lw-tabs__scroll:active { background: ${layer('pressed')}; }
.lw-tabs__scroll svg { width: 16px; height: 16px; }
.lw-tabs__scroll:dir(rtl) svg { transform: scaleX(-1); }
.lw-tabs__panel .lw-tabs__scroll { height: 32px; }
/* The scroll buttons show only where the pointer hovers. On a touch screen the reader swipes. */
@media (hover: hover) and (pointer: fine) {
  .lw-tabs[data-overflow="start"] > .lw-tabs__scroll[data-side="start"], .lw-tabs[data-overflow="both"] > .lw-tabs__scroll[data-side="start"],
  .lw-tabs[data-overflow="end"] > .lw-tabs__scroll[data-side="end"], .lw-tabs[data-overflow="both"] > .lw-tabs__scroll[data-side="end"] { display: flex; }
}
.lw-tabs[data-overflow="start"] > .lw-tabs__list { mask-image: linear-gradient(to right, transparent, black 48px); }
.lw-tabs[data-overflow="end"] > .lw-tabs__list { mask-image: linear-gradient(to right, black calc(100% - 48px), transparent); }
.lw-tabs[data-overflow="both"] > .lw-tabs__list { mask-image: linear-gradient(to right, transparent, black 48px, black calc(100% - 48px), transparent); }
.lw-tabs[data-overflow="start"]:dir(rtl) > .lw-tabs__list { mask-image: linear-gradient(to left, transparent, black 48px); }
.lw-tabs[data-overflow="end"]:dir(rtl) > .lw-tabs__list { mask-image: linear-gradient(to left, black calc(100% - 48px), transparent); }
@media (prefers-reduced-motion: no-preference) {
  .lw-tabs__list { scroll-behavior: smooth; }
}

.lw-menu { position: relative; display: inline-block; }
.lw-menu__list {
  position: fixed;
  inset: auto;
  min-width: 180px;
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  list-style: none;
  z-index: 40;
}
.lw-menu__item {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--lw-color-on-surface);
  font: 14px/1.4 var(--lw-font-sans);
  text-align: left;
  cursor: pointer;
  transition: ${FEEDBACK};
}
.lw-menu__item:hover, .lw-menu__item:focus { background: ${layer('hover')}; outline: none; }
.lw-menu__item:active:not(:disabled) { background: ${layer('pressed')}; }
.lw-menu__item:disabled { cursor: not-allowed; opacity: 0.5; }
${outlineControl('.lw-menu__trigger')}
${outlineStates(['.lw-menu__trigger'])}
@media (prefers-reduced-motion: reduce) {
  .lw-tabs__tab, .lw-tabs__scroll, .lw-menu__item, .lw-menu__trigger { transition: none; }
  .lw-menu__trigger:active { transform: none; }
}
`,
};
