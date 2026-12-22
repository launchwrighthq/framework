// The rules of the picker field. `Field` draws the label and the messages around it.
import { FOCUS_RING, type KitCssPart } from './shared.mts';
import { hitBand, TINT } from './touch.mts';

export const PICKER_FIELD_PART: KitCssPart = {
  name: 'picker-field',
  components: ['picker-field'],
  contexts: [],
  css: `.lw-picker-field {
  position: relative;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  height: 36px;
  padding: 0;
  padding-inline: 12px 10px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent);
  color: var(--lw-color-on-surface);
  font: 14px/1.4 var(--lw-font-sans);
  text-align: start;
  cursor: pointer;
  transition: ${TINT};
}
.lw-picker-field--sm { height: 32px; }
.lw-picker-field--lg { height: 44px; }
.lw-picker-field--invalid { border-color: var(--lw-color-error); }
.lw-picker-field:hover:not(:disabled) { background: var(--lw-color-surface-container); }
.lw-picker-field:active:not(:disabled) { background: var(--lw-color-surface-container-high); }
.lw-picker-field:focus-visible ${FOCUS_RING}
.lw-picker-field:focus-visible { border-color: var(--lw-color-primary); }
.lw-picker-field:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-picker-field__icon { display: inline-flex; flex: none; align-items: center; color: var(--lw-color-on-surface-variant); }
.lw-picker-field__icon svg { width: 16px; height: 16px; }
.lw-picker-field__icon img { width: 20px; height: 20px; border-radius: var(--lw-radius-full); object-fit: cover; }
.lw-picker-field__value { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-picker-field__value--empty { color: var(--lw-color-on-surface-variant); }
.lw-picker-field__chevron { flex: none; width: 16px; height: 16px; color: var(--lw-color-on-surface-variant); }
${hitBand('.lw-picker-field')}
@media (prefers-reduced-motion: reduce) {
  .lw-picker-field { transition: none; }
}
`,
};
