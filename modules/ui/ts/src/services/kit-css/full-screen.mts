// The rules of the full screen layer.
import { layerBox, MODAL_GROUND, modalBox, thrownBox } from './modal-box.mts';
import { EASE, INSET, type KitCssPart, LAYER, MOTION } from './shared.mts';
import { HIDDEN_TEXT } from './touch.mts';

export const FULL_SCREEN_PART: KitCssPart = {
  name: 'full-screen',
  components: ['full-screen'],
  contexts: [],
  css: `.lw-full-screen__backdrop { position: fixed; inset: 0; background: var(--lw-scrim); z-index: ${LAYER.sheet}; animation: lw-full-screen-fade ${MOTION.base} ${EASE.out}; }
.lw-full-screen {
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: ${MODAL_GROUND};
  color: var(--lw-color-on-surface);
  font: 14px/1.5 var(--lw-font-sans);
  text-align: start;
  white-space: normal;
  animation: lw-full-screen-rise ${MOTION.base} ${EASE.out};
}
${modalBox('.lw-full-screen', 'transparent')}
${layerBox('.lw-full-screen')}
.lw-full-screen > .lw-full-screen__header { box-sizing: border-box; min-height: calc(64px + ${INSET.top}); padding-top: calc(18px + ${INSET.top}); }
.lw-full-screen > .lw-full-screen__header > :is(.lw-full-screen__close, .lw-full-screen__back) { top: calc(16px + ${INSET.top}); }
.lw-full-screen--bare > .lw-full-screen__header { border-color: transparent; }
.lw-full-screen--bare > .lw-full-screen__header > .lw-full-screen__title ${HIDDEN_TEXT}
.lw-full-screen__body { display: flex; flex-direction: column; }
.lw-full-screen__content { box-sizing: border-box; flex: 1 0 auto; align-content: center; width: 100%; max-width: 640px; margin-inline: auto; }
/* The buttons keep the column of the content on a wide screen. */
.lw-full-screen__footer { justify-content: center; padding-inline: max(24px, calc(50% - 296px)); }
.lw-full-screen--drag > .lw-full-screen__header { cursor: grab; }
.lw-full-screen--drag[data-dragging] > .lw-full-screen__header { cursor: grabbing; }
.lw-full-screen__backdrop[data-state="closed"] { animation: lw-full-screen-fade ${MOTION.base} ease-in reverse forwards; }
.lw-full-screen__backdrop[data-state="closed"] > .lw-full-screen { animation: lw-full-screen-rise ${MOTION.base} ease-in reverse forwards; }
${thrownBox('.lw-full-screen')}
@keyframes lw-full-screen-fade { from { opacity: 0; } }
@keyframes lw-full-screen-rise { from { transform: translateY(16px); } }
@media (prefers-reduced-motion: reduce) {
  .lw-full-screen__backdrop, .lw-full-screen, .lw-full-screen__backdrop[data-state="closed"], .lw-full-screen__backdrop[data-state="closed"] > .lw-full-screen { animation: none; }
  .lw-full-screen__backdrop[data-state="closed"] > .lw-full-screen[data-thrown] { animation: none; }
  .lw-full-screen__close, .lw-full-screen__back { transition: none; }
}
`,
};
