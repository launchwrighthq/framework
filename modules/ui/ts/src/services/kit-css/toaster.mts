// The rules of the toasts and their region.
import { EASE, FEEDBACK, FOCUS_RING, type KitCssPart, layer, LAYER, MOTION, RAISED } from './shared.mts';

export const TOASTER_PART: KitCssPart = {
  name: 'toaster',
  components: ['toast'],
  contexts: [],
  css: `.lw-toast__region { position: fixed; right: 16px; bottom: 16px; display: grid; gap: 8px; width: min(360px, calc(100vw - 32px)); z-index: ${LAYER.toast}; }
.lw-toast {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 48px;
  padding: 11px 11px 11px 15px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: ${RAISED};
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/20px var(--lw-font-sans);
  animation: lw-toast-in ${MOTION.base} ${EASE.out};
}
/* The colour of the toast is the colour of its icon. The text and the buttons set their own. */
.lw-toast--info { color: var(--lw-color-info); }
.lw-toast--success { color: var(--lw-color-success); }
.lw-toast--warning { color: var(--lw-color-warning); }
.lw-toast--error { color: var(--lw-color-danger); }
.lw-toast--leaving { pointer-events: none; animation: lw-toast-out ${MOTION.fast} ease-in forwards; }
.lw-toast__icon { display: grid; place-items: center; flex: none; align-self: flex-start; width: 16px; height: 20px; margin-right: 12px; }
.lw-toast__icon > svg { width: 16px; height: 16px; }
.lw-toast__text { display: grid; flex: 1; min-width: 0; overflow-wrap: anywhere; }
.lw-toast__message { color: var(--lw-color-on-surface); font-weight: 500; }
.lw-toast__detail { color: var(--lw-color-on-surface-variant); font-size: 13px; }
/* The buttons are taller than a line of text. Their margins keep a toast of one line at 48 px. */
.lw-toast__action { flex: none; height: 28px; margin: -4px 0 -4px 12px; padding: 0 9px; border: 1px solid var(--lw-color-outline); border-radius: 8px; background: none; color: var(--lw-color-on-surface); font: 500 12px/1 var(--lw-font-sans); white-space: nowrap; cursor: pointer; transition: ${FEEDBACK}; }
.lw-toast__close { display: inline-grid; place-items: center; flex: none; width: 24px; height: 24px; margin: -2px 0 -2px 8px; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--lw-color-on-surface-variant); cursor: pointer; transition: ${FEEDBACK}; }
.lw-toast__close svg { width: 16px; height: 16px; }
.lw-toast__action:hover, .lw-toast__close:hover { background: ${layer('hover')}; }
.lw-toast__close:hover { color: var(--lw-color-on-surface); }
.lw-toast__action:active, .lw-toast__close:active { background: ${layer('pressed')}; }
.lw-toast__action:focus-visible, .lw-toast__close:focus-visible ${FOCUS_RING}
@media (pointer: coarse) {
  .lw-toast__action { height: 36px; margin-block: -8px; padding: 0 12px; }
  .lw-toast__close { width: 36px; height: 36px; margin: -8px -4px -8px 4px; }
}
.lw-toast__region--top { top: 16px; bottom: auto; left: 50%; right: auto; transform: translateX(-50%); }
.lw-toast__region--top-end { top: 16px; bottom: auto; }
.lw-toast__region--bottom { left: 50%; right: auto; transform: translateX(-50%); }
/* While a modal overlay is open: away from the actions at the bottom of a dialog. It follows the placement rules, so it wins. */
.lw-toast__region--clear { top: 16px; bottom: auto; left: 50%; right: auto; transform: translateX(-50%); }
/* A toast comes from the edge that its region sits at, and leaves to it. */
.lw-toast__region--top > .lw-toast, .lw-toast__region--top-end > .lw-toast, .lw-toast__region--clear > .lw-toast { animation-name: lw-toast-in-top; }
.lw-toast__region--top > .lw-toast--leaving, .lw-toast__region--top-end > .lw-toast--leaving, .lw-toast__region--clear > .lw-toast--leaving { animation-name: lw-toast-out-top; }
@keyframes lw-toast-in { from { opacity: 0; transform: translateY(8px); } }
@keyframes lw-toast-out { to { opacity: 0; transform: translateY(8px); } }
@keyframes lw-toast-in-top { from { opacity: 0; transform: translateY(-8px); } }
@keyframes lw-toast-out-top { to { opacity: 0; transform: translateY(-8px); } }
@media (prefers-reduced-motion: reduce) {
  .lw-toast__region > .lw-toast { animation-duration: 0s; }
  .lw-toast__action, .lw-toast__close { transition: none; }
}
`,
};
