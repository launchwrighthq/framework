// The rules of the page indicator.
import { type KitCssPart, ON_ART } from './shared.mts';

export const PAGE_INDICATOR_PART: KitCssPart = {
  name: 'page-indicator',
  components: ['page-indicator'],
  contexts: [],
  css: `.lw-page-indicator { --lw-page-indicator-on: var(--lw-color-on-surface); --lw-page-indicator-off: color-mix(in srgb, var(--lw-color-on-surface) 45%, transparent); display: flex; align-items: center; min-width: 0; }
.lw-page-indicator--art { --lw-page-indicator-on: ${ON_ART}; --lw-page-indicator-off: color-mix(in srgb, ${ON_ART} 55%, transparent); }
.lw-page-indicator--bars { width: 100%; }
.lw-page-indicator__item { display: flex; flex: none; align-items: center; justify-content: center; box-sizing: border-box; min-width: 0; height: 24px; margin: 0; padding: 0 4px; border: 0; border-radius: var(--lw-radius-sm); background: none; }
button.lw-page-indicator__item { cursor: pointer; -webkit-tap-highlight-color: transparent; }
.lw-page-indicator__item:focus-visible { outline: 2px solid var(--lw-page-indicator-on); outline-offset: -1px; }
.lw-page-indicator__mark { position: relative; display: block; width: 8px; height: 8px; overflow: hidden; border-radius: var(--lw-radius-full); background: var(--lw-page-indicator-off); transition: width var(--lw-motion, 200ms) var(--lw-ease, ease), background-color var(--lw-motion, 200ms) var(--lw-ease, ease); }
/* A press area is 24 px wide on a dot of 8 px. */
button.lw-page-indicator__item--dot { min-width: 24px; }
.lw-page-indicator__item--dot > .lw-page-indicator__mark--on { width: 20px; }
.lw-page-indicator__item--bar { flex: 1; padding: 0 2px; }
.lw-page-indicator__item--bar > .lw-page-indicator__mark { width: 100%; height: 4px; }
.lw-page-indicator__mark--on { background: var(--lw-page-indicator-on); }
@media (hover: hover) {
  button.lw-page-indicator__item:hover > .lw-page-indicator__mark:not(.lw-page-indicator__mark--on) { background: color-mix(in srgb, var(--lw-page-indicator-on) 75%, transparent); }
}
.lw-page-indicator__fill { position: absolute; inset: 0; border-radius: inherit; background: var(--lw-page-indicator-on); transform-origin: left; animation: lw-page-indicator-fill linear both; }
[dir="rtl"] .lw-page-indicator__fill { transform-origin: right; }
@keyframes lw-page-indicator-fill { from { transform: scaleX(0); } }
@media (prefers-reduced-motion: reduce) {
  .lw-page-indicator__mark { transition: none; }
  .lw-page-indicator__fill { animation: none; }
}
`,
};
