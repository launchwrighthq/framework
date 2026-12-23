// The rules of the slider.
import { FIELD_ROOT, HIT, type KitCssPart, solid } from './shared.mts';
import { HIDDEN_TEXT, TINT } from './touch.mts';

const THUMB = 20;
const RAIL = 6;
// The thumb covers the end of the fill at each value: the two differ by half a thumb at most.
const RAIL_BOX = `content: ""; position: absolute; top: 50%; inset-inline-start: 0; height: ${RAIL}px; border-radius: var(--lw-radius-full); transform: translateY(-50%);`;
const THUMB_BOX = `box-sizing: border-box; width: ${THUMB}px; height: ${THUMB}px; border: 2px solid var(--lw-color-primary); border-radius: var(--lw-radius-full); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-shadow-1); transition: ${TINT};`;
// A browser drops a rule whose selector list names a pseudo-element it does not know, so each engine gets its own rule.
const thumb = (state: string, rules: string): string => ['::-webkit-slider-thumb', '::-moz-range-thumb'].map((part) => `.lw-slider__field${state}${part} { ${rules} }`).join('\n');

export const SLIDER_PART: KitCssPart = {
  name: 'slider',
  components: ['slider'],
  contexts: [],
  css: `.lw-slider ${FIELD_ROOT}
.lw-slider__head, .lw-slider__scale { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
.lw-slider__label { min-width: 0; font-weight: 500; }
.lw-slider__label--hidden ${HIDDEN_TEXT}
.lw-slider__value { flex: none; margin-inline-start: auto; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-slider__scale { color: var(--lw-color-on-surface-variant); font-size: 12px; line-height: 18px; }
.lw-slider__track { position: relative; display: grid; min-width: 0; }
.lw-slider__track::before { ${RAIL_BOX} width: 100%; background: var(--lw-color-surface-container-highest); }
.lw-slider__fill { ${RAIL_BOX} background: var(--lw-color-primary); }
.lw-slider__field { position: relative; appearance: none; box-sizing: border-box; width: 100%; min-width: 0; height: 24px; margin: 0; background: transparent; cursor: pointer; }
.lw-slider__field::-webkit-slider-thumb { appearance: none; ${THUMB_BOX} }
.lw-slider__field::-moz-range-thumb { ${THUMB_BOX} }
${thumb(':hover:not(:disabled)', `border-color: ${solid('primary', 'hover')};`)}
${thumb(':active:not(:disabled)', 'background: var(--lw-color-primary-container);')}
.lw-slider__field:focus-visible { outline: none; }
${thumb(':focus-visible', 'box-shadow: var(--lw-focus-ring);')}
.lw-slider__field:disabled { cursor: not-allowed; }
.lw-slider__track:has(> :disabled) { opacity: 0.5; }
/* The press area grows on a touch screen, and the block keeps its height. */
@media (pointer: coarse) {
  .lw-slider__field { height: ${HIT}; margin-block: calc((24px - ${HIT}) / 2); }
}
@media (prefers-reduced-motion: reduce) {
  .lw-slider__field::-webkit-slider-thumb { transition: none; }
  .lw-slider__field::-moz-range-thumb { transition: none; }
}
`,
};
