// The rules of the choice tile and of the row of tiles.
import { FOCUS_RING, HIT, type KitCssPart } from './shared.mts';
import { CHOSEN, chosenFill, HIDDEN_TEXT, TINT } from './touch.mts';

const OFF = ':is(:disabled, :has(> :disabled))';

export const CHOICE_TILE_PART: KitCssPart = {
  name: 'choice-tile',
  components: ['choice-tile'],
  contexts: [],
  css: `.lw-choice-tile__row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; width: 100%; }
.lw-choice-tile {
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  min-height: 84px;
  padding: 12px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-md);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  font: 500 14px/20px var(--lw-font-sans);
  text-align: center;
  cursor: pointer;
  transition: ${TINT};
}
.lw-choice-tile--sm { flex-direction: row; gap: 8px; min-height: ${HIT}; padding: 6px 12px; }
.lw-choice-tile:not(${OFF}):hover { background: var(--lw-color-surface-container); }
.lw-choice-tile:not(${OFF}):active { background: var(--lw-color-surface-container-high); }
.lw-choice-tile--selected { ${CHOSEN} }
.lw-choice-tile--selected:not(${OFF}):hover { background: ${chosenFill('hover')}; }
.lw-choice-tile--selected:not(${OFF}):active { background: ${chosenFill('pressed')}; }
.lw-choice-tile:is(:focus-visible, :has(> input:focus-visible)) ${FOCUS_RING}
.lw-choice-tile${OFF} { cursor: not-allowed; opacity: 0.5; }
/* The control of a tile that is a label: it keeps its focus and its keys, and the tile draws it. */
.lw-choice-tile > input ${HIDDEN_TEXT}
.lw-choice-tile__icon { display: inline-flex; flex: none; color: var(--lw-color-on-surface-variant); }
.lw-choice-tile--selected > .lw-choice-tile__icon { color: inherit; }
.lw-choice-tile__icon svg { width: 24px; height: 24px; }
.lw-choice-tile--sm > .lw-choice-tile__icon svg { width: 18px; height: 18px; }
.lw-choice-tile--sm > .lw-choice-tile__label { text-align: start; }
.lw-choice-tile__label { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) {
  .lw-choice-tile { transition: none; }
}
`,
};
