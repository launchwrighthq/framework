// The rules of the chip.
import { FOCUS_RING, type KitCssPart, LIVE } from './shared.mts';
import { CHOSEN, chosenFill, hitBand, TINT } from './touch.mts';

export const CHIP_PART: KitCssPart = {
  name: 'chip',
  components: ['chip'],
  contexts: [],
  css: `.lw-chip {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-full);
  background: transparent;
  color: var(--lw-color-on-surface);
  font: 500 14px/1.4 var(--lw-font-sans);
  text-decoration: none;
  transition: ${TINT};
}
.lw-chip--sm { gap: 4px; height: 24px; padding: 0 8px; font-size: 12px; }
.lw-chip--live { cursor: pointer; }
.lw-chip--live${LIVE}:hover { background: var(--lw-color-surface-container); }
.lw-chip--live${LIVE}:active { background: var(--lw-color-surface-container-high); }
.lw-chip--selected { ${CHOSEN} }
.lw-chip--live.lw-chip--selected${LIVE}:hover { background: ${chosenFill('hover')}; }
.lw-chip--live.lw-chip--selected${LIVE}:active { background: ${chosenFill('pressed')}; }
.lw-chip:focus-visible ${FOCUS_RING}
.lw-chip:is(:disabled, [aria-disabled="true"]) { cursor: not-allowed; opacity: 0.5; }
.lw-chip__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-chip__icon, .lw-chip__end { display: inline-flex; flex: none; align-items: center; }
.lw-chip__icon { margin-inline-start: -4px; }
.lw-chip__end { margin-inline-end: -4px; }
.lw-chip svg { flex: none; width: 16px; height: 16px; }
.lw-chip--sm svg { width: 12px; height: 12px; }
${hitBand('.lw-chip--live')}
@media (prefers-reduced-motion: reduce) {
  .lw-chip { transition: none; }
}
`,
};
