// The rules of the option row and of the frame around a list of them.
import { HIT, type KitCssPart, layer } from './shared.mts';
import { PACE } from './touch.mts';

const LIVE_ROW = '.lw-option-row--live:not(:disabled, [aria-disabled="true"], :has(> :disabled))';

export const OPTION_ROW_PART: KitCssPart = {
  name: 'option-row',
  components: ['option-row'],
  contexts: [],
  css: `.lw-option-row__list { display: grid; min-width: 0; overflow: hidden; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); }
.lw-option-row {
  position: relative;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: max(48px, ${HIT});
  padding: 8px 14px;
  border: 0;
  background: none;
  color: var(--lw-color-on-surface);
  font: 500 14px/20px var(--lw-font-sans);
  text-align: start;
  text-decoration: none;
  transition: background-color ${PACE};
}
.lw-option-row__list > .lw-option-row + .lw-option-row { border-top: 1px solid var(--lw-color-outline-variant); }
.lw-option-row--live { cursor: pointer; }
${LIVE_ROW}:hover { background: ${layer('hover')}; }
${LIVE_ROW}:active { background: ${layer('pressed')}; }
.lw-option-row--danger { color: var(--lw-color-error); }
/* The ring goes inside the row, because the frame of the list clips what is outside it. */
.lw-option-row:is(:focus-visible, :has(> .lw-option-row__input:focus-visible)) { outline: 2px solid var(--lw-color-primary); outline-offset: -2px; border-radius: var(--lw-radius-sm); }
.lw-option-row:is(:disabled, [aria-disabled="true"], :has(> .lw-option-row__input:disabled)) { cursor: not-allowed; opacity: 0.5; }
/* The radio covers the row, so assistive technology finds it where the row is. */
.lw-option-row__input { appearance: none; position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: inherit; }
.lw-option-row__lead { display: inline-flex; flex: none; align-items: center; margin-inline-end: 4px; }
.lw-option-row__lead > svg { width: 20px; height: 20px; }
/* The label and the value both give way, so a long value does not hide the label. */
.lw-option-row__label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-option-row__value { flex: 0 1 auto; min-width: 0; overflow: hidden; color: var(--lw-color-on-surface-variant); font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.lw-option-row__control { display: inline-flex; flex: none; align-items: center; }
.lw-option-row__mark { flex: none; width: 18px; height: 18px; color: var(--lw-color-on-surface-variant); }
.lw-option-row__mark--tick { color: var(--lw-color-primary); }
.lw-option-row--danger > .lw-option-row__mark { color: inherit; }
/* The CSS build of an app can turn :dir() into a list of languages, so the rule reads the attribute. */
[dir="rtl"] .lw-option-row__mark--chevron { transform: scaleX(-1); }
@media (prefers-reduced-motion: reduce) {
  .lw-option-row { transition: none; }
}
`,
};
