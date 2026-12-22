// The rules of the date field.
import { FEEDBACK, FIELD_ROOT, type KitCssPart } from './shared.mts';

export const DATE_INPUT_PART: KitCssPart = {
  name: 'date-input',
  components: ['date-input'],
  contexts: ['popover', 'button'],
  css: `.lw-date-input ${FIELD_ROOT}
.lw-date-input__label { font-weight: 500; }
.lw-date-input__control {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  min-width: 0;
  height: 36px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent);
}
.lw-date-input__control--invalid { border-color: var(--lw-color-error); }
.lw-date-input__control--disabled { cursor: not-allowed; opacity: 0.5; }
.lw-date-input__control:has(> .lw-date-input__field:focus-visible) { border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); }
.lw-date-input__field { flex: 1 1 0; width: 0; min-width: 0; height: 100%; padding: 0 4px 0 12px; border: 0; outline: none; background: none; color: inherit; font: inherit; }
.lw-date-input__field:disabled { cursor: not-allowed; }
.lw-date-input__field::placeholder { color: var(--lw-color-on-surface-variant); opacity: 1; }
.lw-date-input__icon { flex: none; width: 16px; height: 16px; margin-inline-end: 11px; color: var(--lw-color-on-surface-variant); }
.lw-date-input__picker { display: flex; flex: none; margin-inline-end: 5px; }
.lw-date-input .lw-date-input__open[aria-expanded] {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: calc(var(--lw-radius-sm) - 4px);
  background: transparent;
  color: var(--lw-color-on-surface-variant);
  transition: ${FEEDBACK};
}
.lw-date-input .lw-date-input__open[aria-expanded]:hover, .lw-date-input .lw-date-input__open[aria-expanded="true"] { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-date-input__open svg { width: 16px; height: 16px; }
.lw-date-input__name { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.lw-date-input .lw-popover__panel { min-width: 0; padding: 4px 11px 11px; }
.lw-date-input__time { display: flex; align-items: center; gap: 5px; margin: 0 -11px; padding: 13px 3px 0 13px; border-top: 1px solid var(--lw-color-outline-variant); font-weight: 400; }
.lw-date-input__time > svg { flex: none; width: 16px; height: 16px; margin-inline-end: 5px; color: var(--lw-color-on-surface-variant); }
.lw-date-input__part {
  box-sizing: border-box;
  width: 48px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  color: inherit;
  font: inherit;
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.lw-date-input__part:focus-visible { outline: none; border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); }
.lw-date-input__zone { flex: 1 1 0; min-width: 0; margin-inline-start: 7px; overflow: hidden; color: var(--lw-color-on-surface-variant); font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.lw-date-input__time > .lw-button { color: var(--lw-color-primary); }
.lw-date-input__hint { margin: 0; color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-date-input__error { display: flex; gap: 5px; margin: 0; color: var(--lw-color-error); font-size: 12px; }
.lw-date-input__error svg { flex: none; width: 12px; height: 12px; margin-top: 2px; }
@media (prefers-reduced-motion: reduce) {
  .lw-date-input .lw-date-input__open[aria-expanded] { transition: none; }
}
`,
};
