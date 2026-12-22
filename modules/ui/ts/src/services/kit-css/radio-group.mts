// The rules of the radio group.
import { FEEDBACK, FOCUS_RING, type KitCssPart, solid } from './shared.mts';

const LIVE_ITEM = '.lw-radio-group__item:hover > .lw-radio-group__input';

export const RADIO_GROUP_PART: KitCssPart = {
  name: 'radio-group',
  components: ['radio-group'],
  contexts: [],
  css: `.lw-radio-group { display: grid; gap: 8px; min-width: 0; margin: 0; padding: 0; border: 0; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-radio-group--horizontal { display: flex; flex-wrap: wrap; gap: 8px 24px; }
.lw-radio-group__legend { margin-bottom: 4px; padding: 0; font-weight: 500; }
.lw-radio-group__item { display: inline-grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; justify-self: start; gap: 0 10px; cursor: pointer; }
.lw-radio-group__item:has(> .lw-radio-group__input:disabled) { cursor: not-allowed; }
.lw-radio-group__hint { grid-column: 2; color: var(--lw-color-on-surface-variant); font-size: 12px; line-height: 18px; }
.lw-radio-group__input {
  appearance: none;
  box-sizing: border-box;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  margin: 0;
  border: 1.5px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-surface-container-lowest);
  cursor: inherit;
  transition: ${FEEDBACK};
}
.lw-radio-group__input::before { content: ""; width: 9px; height: 9px; border-radius: var(--lw-radius-full); background: var(--lw-color-primary); opacity: 0; }
.lw-radio-group__input:checked { border-color: var(--lw-color-primary); }
.lw-radio-group__input:checked::before { opacity: 1; }
${LIVE_ITEM}:not(:disabled, :checked) { border-color: var(--lw-color-on-surface-variant); }
${LIVE_ITEM}:checked:not(:disabled) { border-color: ${solid('primary', 'hover')}; }
.lw-radio-group__item:active > .lw-radio-group__input:not(:disabled) { background: var(--lw-color-surface-container-high); }
.lw-radio-group[aria-invalid="true"] .lw-radio-group__item > .lw-radio-group__input:not(:checked) { border-color: var(--lw-color-error); }
.lw-radio-group__input:focus-visible ${FOCUS_RING}
.lw-radio-group__input:disabled { opacity: 0.5; }
.lw-radio-group__error { display: flex; flex-basis: 100%; gap: 5px; margin: 0; color: var(--lw-color-error); font-size: 12px; line-height: 18px; }
.lw-radio-group__error > svg { flex: none; width: 12px; height: 12px; margin-top: 3px; }
/* A forced palette drops the drawn fills, so the browser draws its own radio there. */
@media (forced-colors: active) {
  .lw-radio-group__input { appearance: auto; }
  .lw-radio-group__input::before { content: none; }
}
/* Feedback without motion: the colours of hover and press stay, the transition goes. */
@media (prefers-reduced-motion: reduce) {
  .lw-radio-group__input { transition: none; }
}
`,
};
