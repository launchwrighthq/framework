// The rules of the controls module: button, input, select, checkbox, text area and toggle.
import { FEEDBACK, FIELD_ROOT, FOCUS_RING, type KitCssPart, layer, LIVE, solid, TEXT_BOX } from './shared.mts';

export const CONTROLS_PART: KitCssPart = {
  name: 'controls',
  components: ['button', 'input', 'select', 'checkbox', 'textarea', 'toggle'],
  contexts: [],
  css: `.lw-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 36px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: var(--lw-radius-sm);
  font: 500 14px/20px var(--lw-font-sans);
  white-space: nowrap;
  text-decoration: none;
  cursor: pointer;
  background: var(--lw-color-primary);
  color: var(--lw-color-on-primary);
  transition: ${FEEDBACK};
}
.lw-button:hover${LIVE} { background: ${solid('primary', 'hover')}; }
.lw-button:active${LIVE} { background: ${solid('primary', 'pressed')}; transform: translateY(1px); }
.lw-button:focus-visible, .lw-input__field:focus-visible, .lw-select__field:focus-visible, .lw-checkbox__box:focus-visible,
.lw-toggle:focus-visible, .lw-textarea__field:focus-visible ${FOCUS_RING}
.lw-button:disabled, .lw-button[aria-disabled="true"] { cursor: not-allowed; opacity: 0.5; }
.lw-button--secondary { background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); border-color: var(--lw-color-outline-variant); box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent); }
.lw-button--secondary:hover${LIVE} { background: var(--lw-color-surface-container); border-color: var(--lw-color-outline); }
.lw-button--secondary:active${LIVE} { background: var(--lw-color-surface-container-high); }
.lw-button--ghost { background: transparent; color: var(--lw-color-on-surface); }
.lw-button--ghost:hover${LIVE} { background: ${layer('hover')}; }
.lw-button--ghost:active${LIVE} { background: ${layer('pressed')}; }
.lw-button--danger { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-button--danger:hover${LIVE} { background: ${solid('danger', 'hover')}; }
.lw-button--danger:active${LIVE} { background: ${solid('danger', 'pressed')}; }
.lw-button--sm { height: 32px; padding: 0 12px; }
.lw-button svg { flex: none; width: 16px; height: 16px; }
.lw-button--sm:has(> svg:first-child) { padding-left: 10px; }
.lw-button--lg { height: 44px; padding: 0 20px; font-size: 15px; }

.lw-input, .lw-select { display: grid; gap: 4px; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-input__label, .lw-select__label { font-weight: 500; }
.lw-input__field, .lw-select__field {
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent);
  color: var(--lw-color-on-surface);
  font: inherit;
}
.lw-input__field:focus-visible, .lw-select__field:focus-visible, .lw-textarea__field:focus-visible { border-color: var(--lw-color-primary); }
.lw-select__control { position: relative; display: grid; }
.lw-select__control > .lw-select__field { appearance: none; padding-right: 36px; cursor: pointer; }
.lw-select__chevron { position: absolute; top: 50%; right: 12px; width: 16px; height: 16px; transform: translateY(-50%); color: var(--lw-color-on-surface-variant); pointer-events: none; }
.lw-select__field:disabled, .lw-input__field:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-input__field::placeholder { color: var(--lw-color-on-surface-variant); }
.lw-input__field[aria-invalid="true"], .lw-select__field[aria-invalid="true"] { border-color: var(--lw-color-error); }
.lw-input__hint { color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-input__error, .lw-select__error { color: var(--lw-color-error); font-size: 12px; }

.lw-checkbox { display: inline-flex; align-items: center; gap: 8px; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); cursor: pointer; }
.lw-checkbox__box { width: 18px; height: 18px; margin: 0; accent-color: var(--lw-color-primary); }

.lw-textarea ${FIELD_ROOT}
.lw-textarea__label { font-weight: 500; }
.lw-textarea__field ${TEXT_BOX}
.lw-textarea__field { min-height: 88px; resize: vertical; }
.lw-textarea__field[aria-invalid="true"] { border-color: var(--lw-color-error); }
.lw-textarea__hint { color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-textarea__error { color: var(--lw-color-error); font-size: 12px; }

.lw-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: none;
  font: 14px/1.4 var(--lw-font-sans);
  color: var(--lw-color-on-surface);
  cursor: pointer;
}
.lw-toggle__track {
  position: relative;
  width: 44px;
  height: 24px;
  border: 2px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-surface-container-highest);
  transition: ${FEEDBACK};
}
.lw-toggle__thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 14px;
  height: 14px;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-outline);
  transition: transform 120ms ease;
}
.lw-toggle[aria-checked="true"] .lw-toggle__track { border-color: var(--lw-color-primary); background: var(--lw-color-primary); }
.lw-toggle[aria-checked="true"] .lw-toggle__thumb { background: var(--lw-color-on-primary); transform: translateX(20px); }
.lw-toggle:hover:not(:disabled) .lw-toggle__track { border-color: var(--lw-color-on-surface-variant); }
.lw-toggle:active:not(:disabled) .lw-toggle__track { background: var(--lw-color-outline-variant); }
.lw-toggle[aria-checked="true"]:hover:not(:disabled) .lw-toggle__track { border-color: ${solid('primary', 'hover')}; background: ${solid('primary', 'hover')}; }
.lw-toggle[aria-checked="true"]:active:not(:disabled) .lw-toggle__track { border-color: ${solid('primary', 'pressed')}; background: ${solid('primary', 'pressed')}; }
.lw-toggle:disabled { cursor: not-allowed; opacity: 0.5; }
/* Feedback without motion: the colours of hover and press stay, the transition and the move go. */
@media (prefers-reduced-motion: reduce) {
  .lw-button, .lw-toggle__track, .lw-toggle__thumb { transition: none; }
  .lw-button:active${LIVE} { transform: none; }
}
`,
};
