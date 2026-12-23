// The rules of the dialog.
import { MODAL_GROUND, modalBox } from './modal-box.mts';
import { EASE, type KitCssPart, LAYER, MOTION } from './shared.mts';

export const DIALOG_PART: KitCssPart = {
  name: 'dialog',
  components: ['dialog'],
  contexts: [],
  css: `.lw-dialog__backdrop { position: fixed; inset: 0; display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; padding: 16px; background: var(--lw-scrim); z-index: ${LAYER.sheet}; animation: lw-dialog-fade ${MOTION.base} ${EASE.out}; }
.lw-dialog {
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: min(512px, 100%);
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  overflow: hidden;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-lg);
  background: ${MODAL_GROUND};
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/1.5 var(--lw-font-sans);
  text-align: start;
  white-space: normal;
  animation: lw-dialog-rise ${MOTION.base} ${EASE.out};
}
.lw-dialog--sm { width: min(384px, 100%); }
.lw-dialog--md { width: min(448px, 100%); }
.lw-dialog--xl { width: min(576px, 100%); }
.lw-dialog--2xl { width: min(672px, 100%); }
${modalBox('.lw-dialog', 'transparent')}
.lw-dialog__backdrop[data-state="closed"] { animation: lw-dialog-fade ${MOTION.base} ease-in reverse forwards; }
.lw-dialog__backdrop[data-state="closed"] > .lw-dialog { animation: lw-dialog-rise ${MOTION.base} ease-in reverse forwards; }
@keyframes lw-dialog-fade { from { opacity: 0; } }
@keyframes lw-dialog-rise { from { transform: translateY(8px); } }
@media (min-width: 640px) {
  .lw-dialog--2xl { width: min(672px, 90vw); }
}
@media (prefers-reduced-motion: reduce) {
  .lw-dialog__backdrop, .lw-dialog, .lw-dialog__backdrop[data-state="closed"], .lw-dialog__backdrop[data-state="closed"] > .lw-dialog { animation: none; }
  .lw-dialog__close { transition: none; }
}
`,
};
