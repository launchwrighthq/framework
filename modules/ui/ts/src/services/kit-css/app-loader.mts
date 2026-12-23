// The rules of the app loader.
import type { KitCssPart } from './shared.mts';
import { HIDDEN_TEXT } from './touch.mts';

const FADE = 'var(--lw-motion, 200ms) var(--lw-ease-out, ease-out)';

export const APP_LOADER_PART: KitCssPart = {
  name: 'app-loader',
  components: ['app-loader'],
  contexts: [],
  css: `.lw-app-loader { position: fixed; inset: 0; z-index: var(--lw-layer-toast, 60); display: grid; place-items: center; pointer-events: none; font: 14px/20px var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-app-loader--box { position: absolute; z-index: 1; }
.lw-app-loader[data-phase="leaving"] { opacity: 0; transition: opacity ${FADE}; }
/* A cover hides the page under the loader and takes its presses. */
.lw-app-loader--cover:not([data-phase="hidden"]) { background: var(--lw-color-surface); }
.lw-app-loader--cover[data-phase="shown"] { pointer-events: auto; }
.lw-app-loader__mark { display: grid; justify-items: center; gap: 12px; animation: lw-app-loader-in ${FADE}; }
.lw-app-loader__ring { box-sizing: border-box; width: 40px; height: 40px; border: 3px solid var(--lw-color-outline-variant); border-top-color: var(--lw-color-primary); border-radius: var(--lw-radius-full); animation: lw-app-loader-turn 0.8s linear infinite; }
.lw-app-loader__label ${HIDDEN_TEXT}
@keyframes lw-app-loader-in { from { opacity: 0; } }
@keyframes lw-app-loader-turn { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .lw-app-loader[data-phase="leaving"] { transition: none; }
  .lw-app-loader__mark, .lw-app-loader__ring { animation: none; }
}
`,
};
