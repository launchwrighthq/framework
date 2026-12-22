// The rules of the copy button.
import { FOCUS_RING, type KitCssPart, outlineControl, outlineStates } from './shared.mts';

export const COPY_BUTTON_PART: KitCssPart = {
  name: 'copy-button',
  components: ['copy-button'],
  contexts: [],
  css: `${outlineControl('.lw-copy-button')}
.lw-copy-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.lw-copy-button svg { width: 16px; height: 16px; flex: none; }
${outlineStates(['.lw-copy-button'])}
.lw-copy-button:focus-visible ${FOCUS_RING}
.lw-copy-button--copied { border-color: var(--lw-color-success); color: var(--lw-color-success); }
@media (prefers-reduced-motion: reduce) {
  .lw-copy-button { transition: none; }
  .lw-copy-button:active { transform: none; }
}
`,
};
