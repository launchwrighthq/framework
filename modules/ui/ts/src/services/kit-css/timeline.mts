// The rules of the timeline: the flat list, and the day groups with one row per event.
import { FOCUS_RING, type KitCssPart, layer } from './shared.mts';

export const TIMELINE_PART: KitCssPart = {
  name: 'timeline',
  components: ['timeline'],
  contexts: [],
  css: `.lw-timeline { margin: 0; padding: 0; list-style: none; font: 14px/1.5 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-timeline__item { position: relative; padding: 0 0 16px 24px; border-left: 2px solid var(--lw-color-outline-variant); margin-left: 6px; }
.lw-timeline__marker { position: absolute; left: -7px; top: 4px; width: 12px; height: 12px; border-radius: var(--lw-radius-full); background: var(--lw-color-outline); }
.lw-timeline__item--success .lw-timeline__marker { background: var(--lw-color-success); }
.lw-timeline__item--error .lw-timeline__marker { background: var(--lw-color-danger); }
.lw-timeline__item--info .lw-timeline__marker { background: var(--lw-color-info); }
.lw-timeline__item--warning .lw-timeline__marker { background: var(--lw-color-warning); }
.lw-timeline__row { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; column-gap: 10px; border-radius: 8px; }
.lw-timeline__row > :first-child { justify-self: start; }
/* The time stays above the press area of the row, so its tooltip opens. */
.lw-timeline__time { position: relative; z-index: 1; color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-timeline__title { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; grid-column: 1; min-width: 0; margin: 0; font-weight: 500; overflow-wrap: anywhere; }
.lw-timeline__badge { display: inline-flex; flex: none; }
.lw-timeline__aside { grid-column: 2; grid-row: 1 / span 2; align-self: center; color: var(--lw-color-on-surface-variant); font-size: 12px; font-variant-numeric: tabular-nums; }
.lw-timeline__body { grid-column: 1 / -1; min-width: 0; }
.lw-timeline__row--focused { box-shadow: var(--lw-focus-ring); }
.lw-timeline__open { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.lw-timeline__open::after { content: ""; position: absolute; inset: 0; border-radius: inherit; }
.lw-timeline__open:focus-visible { outline: none; }
.lw-timeline__row:has(> .lw-timeline__title > .lw-timeline__open):hover { background: ${layer('hover')}; }
.lw-timeline__row:has(.lw-timeline__open:focus-visible) ${FOCUS_RING}

/* The day groups. */
.lw-timeline--days { display: grid; gap: 14px; }
.lw-timeline__day { min-width: 0; }
.lw-timeline__day-label { display: block; margin-bottom: 8px; color: var(--lw-color-on-surface-variant); font-size: 12px; font-weight: 500; line-height: 16px; }
.lw-timeline__list { margin: 0; padding: 0; list-style: none; }
.lw-timeline--days .lw-timeline__item { padding: 2px 0 2px 10px; margin-left: 5px; border-left-width: 1px; }
.lw-timeline--days .lw-timeline__marker { box-sizing: border-box; left: -7.5px; top: 13px; width: 14px; height: 14px; border: 2px solid var(--lw-color-surface-container-lowest); }
.lw-timeline--days .lw-timeline__row { grid-template-columns: minmax(40px, auto) minmax(0, 1fr) auto; min-height: 36px; padding: 7px 10px; box-sizing: border-box; }
.lw-timeline--days .lw-timeline__time { font: 12px/22px var(--lw-font-mono); }
.lw-timeline--days .lw-timeline__title { grid-column: 2; font-weight: 400; line-height: 22px; }
.lw-timeline--days .lw-timeline__aside { grid-column: 3; grid-row: 1; align-self: start; line-height: 22px; }
.lw-timeline--days .lw-timeline__body { grid-column: 2 / -1; color: var(--lw-color-on-surface-variant); font-size: 13px; }
`,
};
