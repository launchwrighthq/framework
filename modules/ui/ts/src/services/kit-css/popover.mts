// The rules of the popover.
import { FOCUS_RING, type KitCssPart, outlineControl, outlineStates, RAISED } from './shared.mts';

export const POPOVER_PART: KitCssPart = {
  name: 'popover',
  components: ['popover'],
  contexts: [],
  css: `.lw-popover__trigger:focus-visible ${FOCUS_RING}
.lw-popover { position: relative; display: inline-block; }
${outlineControl('.lw-popover__trigger')}
${outlineStates(['.lw-popover__trigger'])}
.lw-popover__trigger[aria-expanded="true"] { background: var(--lw-color-surface-container); }
.lw-popover__panel {
  position: fixed;
  inset: auto;
  box-sizing: border-box;
  margin: 0;
  min-width: 240px;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px);
  overflow: auto;
  padding: 12px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: ${RAISED};
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  z-index: 40;
}
.lw-popover__panel[hidden] { display: none; }
@media (prefers-reduced-motion: reduce) {
  .lw-popover__trigger { transition: none; }
  .lw-popover__trigger:active { transform: none; }
}
`,
};
