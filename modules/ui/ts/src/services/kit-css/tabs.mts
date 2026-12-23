// The rules of the tabs.
import { FEEDBACK, FOCUS_RING, type KitCssPart, layer } from './shared.mts';

export const TABS_PART: KitCssPart = {
  name: 'tabs',
  components: ['tabs'],
  contexts: [],
  css: `.lw-tabs__tab:focus-visible, .lw-tabs__panel:focus-visible ${FOCUS_RING}
.lw-tabs { position: relative; min-width: 0; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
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
[dir="rtl"] .lw-tabs__scroll svg { transform: scaleX(-1); }
.lw-tabs__panel .lw-tabs__scroll { height: 32px; }

/* Pills: one track, and the selected pill lifts from it. */
.lw-tabs--pills > .lw-tabs__list { box-sizing: border-box; gap: 0; width: fit-content; max-width: 100%; height: 36px; padding: 3px; border-bottom: 0; border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container); }
.lw-tabs--pills > .lw-tabs__list > .lw-tabs__tab { flex: none; height: 30px; padding: 0 14px; border-bottom: 0; border-radius: calc(var(--lw-radius-sm) - 3px); }
.lw-tabs--pills > .lw-tabs__list > .lw-tabs__tab[aria-selected="true"] { background: light-dark(var(--lw-color-surface-container-lowest), var(--lw-color-surface-container-highest)); box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 16%, transparent); }
.lw-tabs--pills > .lw-tabs__list > .lw-tabs__tab:focus-visible { box-shadow: inset 0 0 0 1px var(--lw-color-primary), inset 0 0 0 4px color-mix(in srgb, var(--lw-color-primary) 25%, transparent); }

/* Vertical: the tabs at the left of their panel. On a narrow screen they are one row that scrolls. */
.lw-tabs--vertical > .lw-tabs__list { border-bottom: 0; }
.lw-tabs--vertical > .lw-tabs__list > .lw-tabs__tab { flex: none; gap: 10px; height: 36px; border-bottom: 0; border-radius: var(--lw-radius-sm); }
.lw-tabs--vertical > .lw-tabs__list > .lw-tabs__tab[aria-selected="true"] { background: var(--lw-color-surface-container); }
.lw-tabs__tab svg { flex: none; width: 16px; height: 16px; }
@media (min-width: 640px) {
  .lw-tabs--vertical { display: grid; grid-template-columns: 197px minmax(0, 1fr); }
  .lw-tabs--vertical > .lw-tabs__list { box-sizing: border-box; flex-direction: column; gap: 2px; padding-inline-end: 16px; border-inline-end: 1px solid var(--lw-color-outline-variant); }
  .lw-tabs--vertical > .lw-tabs__panel { grid-column: 2; padding: 0; padding-inline-start: 24px; }
}
/* The scroll buttons show only where the pointer hovers. On a touch screen the reader swipes. */
@media (hover: hover) and (pointer: fine) {
  .lw-tabs[data-overflow="start"] > .lw-tabs__scroll[data-side="start"], .lw-tabs[data-overflow="both"] > .lw-tabs__scroll[data-side="start"],
  .lw-tabs[data-overflow="end"] > .lw-tabs__scroll[data-side="end"], .lw-tabs[data-overflow="both"] > .lw-tabs__scroll[data-side="end"] { display: flex; }
}
.lw-tabs[data-overflow="start"] > .lw-tabs__list { mask-image: linear-gradient(to right, transparent, black 48px); }
.lw-tabs[data-overflow="end"] > .lw-tabs__list { mask-image: linear-gradient(to right, black calc(100% - 48px), transparent); }
.lw-tabs[data-overflow="both"] > .lw-tabs__list { mask-image: linear-gradient(to right, transparent, black 48px, black calc(100% - 48px), transparent); }
[dir="rtl"] .lw-tabs[data-overflow="start"] > .lw-tabs__list { mask-image: linear-gradient(to left, transparent, black 48px); }
[dir="rtl"] .lw-tabs[data-overflow="end"] > .lw-tabs__list { mask-image: linear-gradient(to left, black calc(100% - 48px), transparent); }
@media (prefers-reduced-motion: no-preference) {
  .lw-tabs__list { scroll-behavior: smooth; }
}
@media (prefers-reduced-motion: reduce) {
  .lw-tabs__tab, .lw-tabs__scroll { transition: none; }
}
`,
};
