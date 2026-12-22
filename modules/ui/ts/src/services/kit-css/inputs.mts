// The rules of the inputs module: field, combobox, multi-select, toggle group, radio group, code
// input and copy button.
import { FIELD_ROOT, FOCUS_RING, type KitCssPart, layer, outlineControl, outlineStates, TEXT_BOX } from './shared.mts';

export const INPUTS_PART: KitCssPart = {
  name: 'inputs',
  components: ['field', 'combobox', 'multi-select', 'toggle-group', 'radio-group', 'code-input', 'copy-button'],
  contexts: [],
  css: `${outlineControl('.lw-copy-button, .lw-toggle-group__item')}
.lw-copy-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.lw-copy-button svg { width: 16px; height: 16px; flex: none; }
${outlineStates(['.lw-copy-button', '.lw-toggle-group__item'])}
.lw-copy-button:focus-visible, .lw-toggle-group__item:focus-visible, .lw-combobox__field:focus-visible, .lw-code-input__field:focus-visible ${FOCUS_RING}
.lw-combobox__field:focus-visible, .lw-code-input__field:focus-visible { border-color: var(--lw-color-primary); }

/* Inputs. */
.lw-field, .lw-combobox, .lw-code-input ${FIELD_ROOT}
.lw-field__label, .lw-combobox__label, .lw-code-input__label { font-weight: 500; }
.lw-combobox__field, .lw-code-input__field ${TEXT_BOX}
.lw-field__hint { color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-field__error { color: var(--lw-color-error); font-size: 12px; }
.lw-code-input__field { width: 12ch; font-family: var(--lw-font-mono); letter-spacing: 0.3em; }
.lw-combobox__list, .lw-multi-select__list {
  margin: 0;
  padding: 4px 0;
  list-style: none;
}
.lw-combobox__list {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  max-height: 280px;
  overflow: auto;
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container);
  box-shadow: var(--lw-shadow-3);
  z-index: 40;
}
.lw-combobox__list[hidden] { display: none; }
.lw-combobox__option { padding: 8px 12px; cursor: pointer; }
.lw-combobox__option--active, .lw-combobox__option:hover { background: color-mix(in srgb, var(--lw-color-on-surface) var(--lw-state-hover), transparent); }
.lw-combobox__option:active:not([aria-disabled="true"]) { background: ${layer('pressed')}; }
.lw-combobox__option[aria-selected="true"] { font-weight: 600; }
.lw-combobox__option[aria-disabled="true"] { cursor: not-allowed; opacity: 0.5; }
.lw-combobox__empty { padding: 8px 12px; color: var(--lw-color-on-surface-variant); }
.lw-multi-select { display: inline-block; }
.lw-multi-select__option { padding: 4px 0; }
.lw-toggle-group { display: inline-flex; flex-wrap: wrap; gap: 8px; }
.lw-toggle-group__item { font-weight: 400; }
.lw-toggle-group__item--on { border-color: var(--lw-color-primary); background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); }
.lw-toggle-group__item--on:hover { background: color-mix(in srgb, var(--lw-color-primary-container), var(--lw-color-on-primary-container) var(--lw-state-hover)); }
.lw-toggle-group__item--on:active { background: color-mix(in srgb, var(--lw-color-primary-container), var(--lw-color-on-primary-container) var(--lw-state-pressed)); }
.lw-radio-group { display: grid; gap: 8px; margin: 0; padding: 0; border: 0; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-radio-group__legend { margin-bottom: 4px; font-weight: 500; }
.lw-radio-group__item { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
.lw-radio-group__input { accent-color: var(--lw-color-primary); }
.lw-copy-button--copied { border-color: var(--lw-color-success); color: var(--lw-color-success); }
@media (prefers-reduced-motion: reduce) {
  .lw-copy-button, .lw-toggle-group__item { transition: none; }
  .lw-copy-button:active, .lw-toggle-group__item:active { transform: none; }
}
`,
};
