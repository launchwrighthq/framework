// The rules of the searchable select, which the multi-select shares. The list itself is in the select part.
import { FEEDBACK, FIELD_ROOT, FOCUS_RING, type KitCssPart, layer } from './shared.mts';

const ICON_BUTTON = `{
  display: grid;
  flex: none;
  place-items: center;
  padding: 0;
  border: 0;
  background: none;
  color: var(--lw-color-on-surface-variant);
  cursor: pointer;
  transition: ${FEEDBACK};
}`;

export const SEARCHABLE_SELECT_PART: KitCssPart = {
  name: 'searchable-select',
  components: ['combobox'],
  contexts: [],
  css: `.lw-combobox ${FIELD_ROOT}
.lw-combobox__label { font-weight: 500; }
.lw-combobox__label--hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.lw-combobox__control {
  display: flex;
  gap: 6px;
  align-items: center;
  box-sizing: border-box;
  min-width: 0;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent);
  cursor: pointer;
}
.lw-combobox__control:has(> .lw-combobox__chips) { padding-left: 6px; }
.lw-combobox__control--open, .lw-combobox__control:has(> .lw-combobox__field:focus-visible) { border-color: var(--lw-color-primary); box-shadow: var(--lw-focus-ring); }
.lw-combobox__control--disabled { cursor: not-allowed; opacity: 0.5; }
.lw-combobox__field {
  flex: 1 1 0;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: none;
  background: none;
  color: inherit;
  font: inherit;
  text-overflow: ellipsis;
  cursor: inherit;
}
.lw-combobox__field::placeholder, .lw-combobox__search-field::placeholder { color: var(--lw-color-on-surface-variant); opacity: 1; }
.lw-combobox__chevron { flex: none; width: 16px; height: 16px; color: var(--lw-color-on-surface-variant); pointer-events: none; }
.lw-combobox__chips { display: flex; flex: 0 1 auto; gap: 6px; min-width: 0; }
.lw-combobox__chip {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  box-sizing: border-box;
  min-width: 0;
  height: 24px;
  padding-left: 8px;
  border-radius: 8px;
  background: light-dark(var(--lw-color-surface-container-high), var(--lw-color-surface-container-highest));
  font-size: 12px;
  font-weight: 500;
  line-height: 16px;
  white-space: nowrap;
}
.lw-combobox__fold { flex: none; padding-right: 8px; }
.lw-combobox__chip-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.lw-combobox__remove ${ICON_BUTTON}
.lw-combobox__remove { width: 22px; height: 24px; border-radius: 8px; }
.lw-combobox__remove svg { width: 12px; height: 12px; stroke-width: 2.5; }
.lw-combobox__clear ${ICON_BUTTON}
.lw-combobox__clear { width: 24px; height: 24px; margin-right: -4px; border-radius: 8px; }
.lw-combobox__clear svg { width: 16px; height: 16px; }
.lw-combobox__remove:hover:not(:disabled), .lw-combobox__clear:hover { background: ${layer('hover')}; color: var(--lw-color-on-surface); }
.lw-combobox__remove:active:not(:disabled), .lw-combobox__clear:active { background: ${layer('pressed')}; }
.lw-combobox__remove:disabled { cursor: not-allowed; }
.lw-combobox__remove:focus-visible, .lw-combobox__clear:focus-visible, .lw-combobox__foot-clear:focus-visible ${FOCUS_RING}
/* The panel. */
.lw-combobox__search { display: flex; box-sizing: border-box; gap: 8px; align-items: center; height: 38px; padding: 0 12px; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-combobox__search > svg { flex: none; width: 16px; height: 16px; color: var(--lw-color-on-surface-variant); }
.lw-combobox__search-field { flex: 1; width: 0; min-width: 0; height: 100%; padding: 0; border: 0; outline: none; background: none; color: inherit; font: inherit; }
.lw-combobox__spinner {
  flex: none;
  box-sizing: border-box;
  width: 14px;
  height: 14px;
  border: 2px solid var(--lw-color-outline-variant);
  border-top-color: var(--lw-color-primary);
  border-radius: var(--lw-radius-full);
  animation: lw-combobox-spin 0.8s linear infinite;
}
.lw-combobox__list:empty { display: none; }
.lw-combobox__empty { padding: 10px 12px; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-combobox__more { display: flex; gap: 8px; align-items: center; justify-content: center; padding: 10px 12px 14px; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-combobox__foot { display: flex; box-sizing: border-box; gap: 8px; align-items: center; justify-content: space-between; height: 36px; padding: 0 4px 0 12px; border-top: 1px solid var(--lw-color-outline-variant); color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-combobox__foot-clear { height: 28px; padding: 0 8px; border: 0; border-radius: 8px; background: none; color: var(--lw-color-primary); font: 500 13px/1 var(--lw-font-sans); cursor: pointer; transition: ${FEEDBACK}; }
.lw-combobox__foot-clear:hover { background: ${layer('hover')}; }
.lw-combobox__foot-clear:active { background: ${layer('pressed')}; }
@keyframes lw-combobox-spin { to { transform: rotate(360deg); } }
@media (pointer: coarse) {
  .lw-combobox__search-field { font-size: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .lw-combobox__remove, .lw-combobox__clear, .lw-combobox__foot-clear { transition: none; }
  .lw-combobox__spinner { animation: none; }
}
`,
};
