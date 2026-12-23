// The rules of the back button.
import { MODAL_GROUND } from './modal-box.mts';
import { FEEDBACK, FOCUS_RING, HIT, type KitCssPart, layer } from './shared.mts';

export const BACK_BUTTON_PART: KitCssPart = {
  name: 'back-button',
  components: ['back-button'],
  contexts: [],
  css: `.lw-back-button { display: inline-grid; place-items: center; flex: none; box-sizing: border-box; width: ${HIT}; height: ${HIT}; padding: 0; border: 0; border-radius: var(--lw-radius-full); background: none; color: var(--lw-color-on-surface); cursor: pointer; transition: ${FEEDBACK}; }
.lw-back-button:hover { background: ${layer('hover')}; }
.lw-back-button:active { background: ${layer('pressed')}; transform: translateY(1px); }
.lw-back-button--disc { background: color-mix(in srgb, ${MODAL_GROUND} 72%, transparent); backdrop-filter: blur(12px); }
.lw-back-button--disc:hover { background: ${MODAL_GROUND}; }
.lw-back-button--disc:active { background: var(--lw-color-surface-container-high); }
.lw-back-button:focus-visible ${FOCUS_RING}
.lw-back-button svg { width: 24px; height: 24px; }
[dir="rtl"] .lw-back-button svg { transform: scaleX(-1); }
@media (prefers-reduced-motion: reduce) {
  .lw-back-button { transition: none; }
  .lw-back-button:active { transform: none; }
}
`,
};
