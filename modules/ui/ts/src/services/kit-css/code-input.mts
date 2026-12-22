// The rules of the code input.
import { FIELD_ROOT, FOCUS_RING, type KitCssPart, TEXT_BOX } from './shared.mts';

export const CODE_INPUT_PART: KitCssPart = {
  name: 'code-input',
  components: ['code-input'],
  contexts: [],
  css: `.lw-code-input__field:focus-visible ${FOCUS_RING}
.lw-code-input__field:focus-visible { border-color: var(--lw-color-primary); }
/* Inputs. */
.lw-code-input ${FIELD_ROOT}
.lw-code-input__label { font-weight: 500; }
.lw-code-input__field ${TEXT_BOX}
.lw-code-input__field { width: 12ch; font-family: var(--lw-font-mono); letter-spacing: 0.3em; }
`,
};
