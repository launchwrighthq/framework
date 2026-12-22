// The rules of the calendar.
import { FEEDBACK, FOCUS_RING, type KitCssPart } from './shared.mts';

export const CALENDAR_PART: KitCssPart = {
  name: 'calendar',
  components: ['calendar'],
  contexts: [],
  css: `.lw-calendar { display: flex; gap: 36px; color: var(--lw-color-on-surface); font: 14px/20px var(--lw-font-sans); }
/* The height of six weeks, so a turn to another month moves nothing under the calendar. */
.lw-calendar__month { width: 252px; min-height: 280px; }
.lw-calendar__head { position: relative; display: grid; place-items: center; height: 32px; }
.lw-calendar__title { font-weight: 500; }
.lw-calendar__turn {
  position: absolute;
  inset-block: 0;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: calc(var(--lw-radius-sm) - 2px);
  background: none;
  color: inherit;
  cursor: pointer;
  transition: ${FEEDBACK};
}
.lw-calendar__turn--back { inset-inline-start: 0; }
.lw-calendar__turn--on { inset-inline-end: 0; }
.lw-calendar__turn svg { width: 16px; height: 16px; }
.lw-calendar__turn:hover:not([aria-disabled="true"]) { background: var(--lw-color-surface-container); }
.lw-calendar__turn:active:not([aria-disabled="true"]) { background: var(--lw-color-surface-container-high); }
.lw-calendar__turn[aria-disabled="true"] { cursor: not-allowed; opacity: 0.4; }
.lw-calendar__turn:focus-visible ${FOCUS_RING}
.lw-calendar__grid { width: 252px; table-layout: fixed; border-collapse: collapse; border-spacing: 0; }
.lw-calendar__weekday { box-sizing: border-box; height: 32px; padding: 4px 0 0; color: var(--lw-color-on-surface-variant); font-size: 12px; font-weight: 400; text-align: center; }
.lw-calendar__cell { position: relative; width: 36px; height: 36px; padding: 0; text-align: center; cursor: pointer; outline: none; -webkit-tap-highlight-color: transparent; }
.lw-calendar__day { position: relative; display: grid; place-items: center; width: 32px; height: 32px; margin: 2px; border-radius: calc(var(--lw-radius-sm) - 2px); }
.lw-calendar__cell:hover:not(.lw-calendar__cell--selected, [aria-disabled="true"]) .lw-calendar__day { background: var(--lw-color-surface-container); }
.lw-calendar__cell[aria-disabled="true"] { color: color-mix(in srgb, var(--lw-color-on-surface-variant) 50%, transparent); cursor: not-allowed; }
/* The band of a range runs behind the days, from the middle of its first day to the middle of its last day. */
.lw-calendar__cell--selected::before { content: ""; position: absolute; inset: 2px 0; background: var(--lw-color-primary-container); }
.lw-calendar__cell--selected { color: var(--lw-color-on-primary-container); }
.lw-calendar__cell--selected:first-child::before { inset-inline-start: -3px; border-start-start-radius: 3px; border-end-start-radius: 3px; }
.lw-calendar__cell--selected:last-child::before { inset-inline-end: -3px; border-start-end-radius: 3px; border-end-end-radius: 3px; }
.lw-calendar__cell--first::before { inset-inline-start: 50%; }
.lw-calendar__cell--last::before { inset-inline-end: 50%; }
.lw-calendar__cell--first .lw-calendar__day, .lw-calendar__cell--last .lw-calendar__day { background: var(--lw-color-primary); color: var(--lw-color-on-primary); font-weight: 600; }
.lw-calendar__cell--today .lw-calendar__day { font-weight: 600; }
.lw-calendar__cell--today .lw-calendar__day::after { content: ""; position: absolute; bottom: 3px; left: 14px; width: 4px; height: 4px; border-radius: var(--lw-radius-full); background: var(--lw-color-primary); }
.lw-calendar__cell--today.lw-calendar__cell--first .lw-calendar__day::after, .lw-calendar__cell--today.lw-calendar__cell--last .lw-calendar__day::after { background: var(--lw-color-on-primary); }
.lw-calendar__cell:focus-visible .lw-calendar__day { box-shadow: var(--lw-focus-ring); }
@media (prefers-reduced-motion: reduce) {
  .lw-calendar__turn { transition: none; }
}
`,
};
