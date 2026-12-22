// The rules of the input and the text area.
import { fieldTexts } from './field.mts';
import { FIELD_ROOT, FOCUS_RING, type KitCssPart, TEXT_BOX } from './shared.mts';
import { hitBand, TINT } from './touch.mts';

const LIFT = 'box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent);';

export const TEXT_INPUT_PART: KitCssPart = {
  name: 'text-input',
  components: ['input', 'textarea'],
  contexts: [],
  css: `.lw-input__field:focus-visible, .lw-textarea__field:focus-visible ${FOCUS_RING}
.lw-input ${FIELD_ROOT}
${fieldTexts('input')}
.lw-input__field {
  box-sizing: border-box;
  min-width: 0;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  ${LIFT}
  color: var(--lw-color-on-surface);
  font: inherit;
}
.lw-input__field:focus-visible, .lw-textarea__field:focus-visible { border-color: var(--lw-color-primary); }
.lw-input__field:disabled, .lw-textarea__field:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-input__field::placeholder, .lw-textarea__field::placeholder { color: var(--lw-color-on-surface-variant); opacity: 1; }
.lw-input__field--sm { height: 32px; }
.lw-input__field--lg { height: 44px; }
.lw-input__field[aria-invalid="true"] { border-color: var(--lw-color-error); }
/* Without an addon the control has no box of its own, and the field draws the border. */
.lw-input__control { display: contents; }
.lw-input__control--framed {
  box-sizing: border-box;
  display: flex;
  align-items: stretch;
  min-width: 0;
  height: 36px;
  overflow: hidden;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  ${LIFT}
}
.lw-input__control--sm { height: 32px; }
.lw-input__control--lg { height: 44px; }
.lw-input__control--framed:has(> .lw-input__field[aria-invalid="true"]) { border-color: var(--lw-color-error); }
.lw-input__control--framed:has(> .lw-input__field:focus-visible) { border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); }
.lw-input__control--framed:has(> .lw-input__field:disabled) { cursor: not-allowed; opacity: 0.5; }
.lw-input__control--framed > .lw-input__field { flex: 1 1 0; width: 100%; height: auto; border: 0; border-radius: 0; background: none; box-shadow: none; }
.lw-input__control--framed > .lw-input__field:disabled { opacity: 1; }
.lw-input__prefix, .lw-input__suffix { display: flex; flex: none; align-items: center; padding: 0 12px; background: var(--lw-color-surface-container); color: var(--lw-color-on-surface-variant); white-space: nowrap; }
.lw-input__prefix { border-inline-end: 1px solid var(--lw-color-outline-variant); }
.lw-input__suffix { border-inline-start: 1px solid var(--lw-color-outline-variant); }
/* The field runs under the icon, so a click on the icon puts the caret in the field. */
.lw-input__icon { display: flex; flex: none; align-items: center; justify-content: center; width: 38px; margin-inline-end: -38px; color: var(--lw-color-on-surface-variant); pointer-events: none; }
.lw-input__icon + .lw-input__field { padding-inline-start: 35px; }
.lw-input__end { display: flex; flex: none; align-items: center; gap: 4px; padding-inline-end: 11px; color: var(--lw-color-on-surface-variant); }
.lw-input__end:has(> button) { padding-inline-end: 5px; }
.lw-input__icon svg, .lw-input__end svg { width: 16px; height: 16px; }
/* The clear button of a search lies over the end of the field, which keeps its own border and size. */
.lw-input__field[type="search"]::-webkit-search-cancel-button { display: none; }
.lw-input__control--search:not(.lw-input__control--framed) { display: grid; grid-template-columns: minmax(0, 1fr); align-items: center; min-width: 0; }
.lw-input__control--search:not(.lw-input__control--framed) > * { grid-area: 1 / 1; }
.lw-input__control--search:not(.lw-input__control--framed) > .lw-input__field { padding-inline-end: 36px; }
.lw-input__clear { position: relative; display: inline-grid; flex: none; align-self: center; justify-self: end; place-items: center; width: 24px; height: 24px; margin-inline-end: 5px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: none; color: var(--lw-color-on-surface-variant); cursor: pointer; transition: ${TINT}; }
.lw-input__clear:hover { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-input__clear:active { background: var(--lw-color-surface-container-high); }
.lw-input__clear:focus-visible ${FOCUS_RING}
.lw-input__clear > svg { width: 16px; height: 16px; }
/* The press area of the button is larger than the frame, so the frame clips only next to a tinted cell. */
.lw-input__control--search.lw-input__control--framed:not(:has(> .lw-input__prefix, > .lw-input__suffix)) { overflow: visible; }
${hitBand('.lw-input__clear')}
.lw-textarea ${FIELD_ROOT}
${fieldTexts('textarea')}
.lw-textarea__field ${TEXT_BOX}
.lw-textarea__field { box-sizing: border-box; min-width: 0; min-height: 88px; resize: vertical; }
.lw-textarea__field--sm { min-height: 60px; padding: 5px 12px; }
.lw-textarea__field--lg { min-height: 124px; padding: 11px 14px; }
.lw-textarea__field[aria-invalid="true"] { border-color: var(--lw-color-error); }
/* The rows set the least height of a field that grows, and the script sets the height. */
.lw-textarea__field--grow { min-height: 0; overflow-y: hidden; resize: none; }
@media (prefers-reduced-motion: reduce) {
  .lw-input__clear { transition: none; }
}
`,
};
