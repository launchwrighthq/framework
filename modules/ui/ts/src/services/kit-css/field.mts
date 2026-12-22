// The rules of the field.
import { FIELD_ROOT, type KitCssPart } from './shared.mts';

/** The label, the hint and the error of a labelled control. `Field`, `Input` and `Textarea` share them. */
export const fieldTexts = (block: 'field' | 'input' | 'textarea'): string => `.lw-${block} { align-content: start; }
.lw-${block}__label { font-weight: 500; }
.lw-${block}__label--hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.lw-${block}__hint { margin: 0; color: var(--lw-color-on-surface-variant); font-size: 12px; line-height: 18px; }
.lw-${block}__error { display: flex; gap: 5px; margin: 0; color: var(--lw-color-error); font-size: 12px; line-height: 18px; }
.lw-${block}__error > svg { flex: none; width: 12px; height: 12px; margin-top: 3px; }
.lw-${block}__error > span { min-width: 0; overflow-wrap: anywhere; }`;

export const FIELD_PART: KitCssPart = {
  name: 'field',
  components: ['field'],
  contexts: [],
  css: `/* Inputs. */
.lw-field ${FIELD_ROOT}
${fieldTexts('field')}
.lw-field__head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.lw-field__aside { display: flex; align-items: center; margin-inline-start: auto; color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-field__aside > a { border-radius: 4px; color: var(--lw-color-primary); font-weight: 500; text-decoration: none; }
.lw-field__aside > a:hover { text-decoration: underline; }
.lw-field__aside > a:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-field__foot { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; min-height: 18px; }
.lw-field__message { min-width: 0; }
.lw-field__count { flex: none; margin-inline-start: auto; color: var(--lw-color-on-surface-variant); font-size: 12px; font-variant-numeric: tabular-nums; line-height: 18px; white-space: nowrap; }
.lw-field__count[data-over="true"] { color: var(--lw-color-error); font-weight: 500; }
`,
};
