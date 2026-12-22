// The rules of the number field.
import { FEEDBACK, type KitCssPart } from './shared.mts';

export const NUMBER_FIELD_PART: KitCssPart = {
  name: 'number-field',
  components: ['number-field'],
  contexts: [],
  css: `.lw-number-field { min-width: 0; }
.lw-number-field__control { display: flex; align-items: center; gap: 10px; min-width: 0; }
.lw-number-field__box {
  box-sizing: border-box;
  display: flex;
  flex: 0 1 168px;
  min-width: 0;
  height: 36px;
  overflow: hidden;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
}
.lw-number-field__box:has(> .lw-number-field__field[aria-invalid="true"]) { border-color: var(--lw-color-error); }
.lw-number-field__box:has(> .lw-number-field__field:focus-visible) { border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); }
.lw-number-field__box:has(> .lw-number-field__field:disabled) { opacity: 0.5; }
.lw-number-field__field {
  box-sizing: border-box;
  flex: 1 1 0;
  width: 0;
  min-width: 0;
  padding: 0 8px;
  border: 0;
  outline: none;
  background: none;
  color: var(--lw-color-on-surface);
  font: inherit;
  font-variant-numeric: tabular-nums;
  text-align: center;
  appearance: textfield;
}
.lw-number-field__field::-webkit-inner-spin-button, .lw-number-field__field::-webkit-outer-spin-button { margin: 0; appearance: none; }
.lw-number-field__field::placeholder { color: var(--lw-color-on-surface-variant); opacity: 1; }
.lw-number-field__field:disabled { cursor: not-allowed; }
.lw-number-field__step {
  display: grid;
  flex: none;
  place-items: center;
  box-sizing: border-box;
  width: 36px;
  padding: 0;
  border: 0;
  background: var(--lw-color-surface-container);
  color: var(--lw-color-on-surface);
  cursor: pointer;
  touch-action: manipulation;
  transition: ${FEEDBACK};
}
.lw-number-field__step:first-child { border-inline-end: 1px solid var(--lw-color-outline-variant); }
.lw-number-field__step:last-child { border-inline-start: 1px solid var(--lw-color-outline-variant); }
.lw-number-field__step svg { width: 16px; height: 16px; }
.lw-number-field__step:hover:not(:disabled) { background: var(--lw-color-surface-container-high); }
.lw-number-field__step:active:not(:disabled) { background: var(--lw-color-surface-container-highest); }
.lw-number-field__step:disabled { cursor: not-allowed; }
.lw-number-field__step:disabled svg { opacity: 0.4; }
.lw-number-field__suffix { flex: none; color: var(--lw-color-on-surface-variant); }
@media (prefers-reduced-motion: reduce) {
  .lw-number-field__step { transition: none; }
}
`,
};
