// The rules of the scroll row and its rail pager.
import { FOCUS_RING, type KitCssPart, outlineControl } from './shared.mts';

/** The fade of the sides that hide items. `at` is the selector tail, `to` the direction of the gradient. */
const fade = (at: string, to: 'left' | 'right', tail = ''): string =>
  `.lw-scroll-row${at} > .lw-scroll-row__track { mask-image: linear-gradient(to ${to}, transparent, black 32px${tail}); }`;

export const SCROLL_ROW_PART: KitCssPart = {
  name: 'scroll-row',
  components: ['scroll-row'],
  contexts: [],
  css: `${outlineControl('.lw-scroll-row__page')}
.lw-scroll-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; color: var(--lw-color-on-surface); font: 14px/1.4 var(--lw-font-sans); }
.lw-scroll-row__head { display: flex; align-items: center; gap: 12px; min-width: 0; min-height: 32px; }
.lw-scroll-row__title { flex: 1; min-width: 0; overflow: hidden; font-weight: 600; font-size: 16px; line-height: 24px; text-overflow: ellipsis; white-space: nowrap; }
.lw-scroll-row__title > :is(h1, h2, h3, h4) { margin: 0; overflow: hidden; font: inherit; text-overflow: ellipsis; }
.lw-scroll-row__pager { display: flex; flex: none; gap: 4px; margin-inline-start: auto; }
.lw-scroll-row__page { display: grid; place-items: center; width: 32px; padding: 0; border-radius: var(--lw-radius-full); }
.lw-scroll-row__page svg { width: 16px; height: 16px; }
[dir="rtl"] .lw-scroll-row__page svg { transform: scaleX(-1); }
.lw-scroll-row__page:hover:not(:disabled) { background: var(--lw-color-surface-container); }
.lw-scroll-row__page:active:not(:disabled) { background: var(--lw-color-surface-container-high); }
.lw-scroll-row__page:focus-visible ${FOCUS_RING}
.lw-scroll-row__page:disabled { cursor: default; opacity: 0.4; }
/* The buttons keep their place when every item shows, so the head does not move. */
.lw-scroll-row:not([data-overflow]) .lw-scroll-row__pager { visibility: hidden; }
.lw-scroll-row__track { display: flex; gap: var(--lw-scroll-row-gap, 12px); box-sizing: border-box; min-width: 0; margin: -4px; padding: 4px; overflow: auto hidden; overscroll-behavior-x: contain; scroll-padding-inline: 4px; scrollbar-width: none; border-radius: var(--lw-radius-sm); }
.lw-scroll-row__track::-webkit-scrollbar { display: none; }
.lw-scroll-row__track > * { flex: none; }
.lw-scroll-row--start > .lw-scroll-row__track { scroll-snap-type: x proximity; }
.lw-scroll-row--start > .lw-scroll-row__track > * { scroll-snap-align: start; }
.lw-scroll-row--center > .lw-scroll-row__track { scroll-snap-type: x mandatory; }
.lw-scroll-row--center > .lw-scroll-row__track > * { scroll-snap-align: center; }
.lw-scroll-row__track:focus-visible { outline: 2px solid var(--lw-color-primary); outline-offset: -1px; }
.lw-scroll-row__track[data-dragging] { cursor: grabbing; }
${fade('[data-overflow="end"]', 'left')}
${fade('[data-overflow="start"]', 'right')}
${fade('[data-overflow="both"]', 'right', ', black calc(100% - 32px), transparent')}
[dir="rtl"] ${fade('[data-overflow="end"]', 'right')}
[dir="rtl"] ${fade('[data-overflow="start"]', 'left')}
/* A finger scrolls the row, so a touch screen needs no buttons. */
@media (hover: none) {
  .lw-scroll-row__pager { display: none; }
}
@media (prefers-reduced-motion: no-preference) {
  .lw-scroll-row__track { scroll-behavior: smooth; }
}
@media (prefers-reduced-motion: reduce) {
  .lw-scroll-row__page { transition: none; }
}
`,
};
