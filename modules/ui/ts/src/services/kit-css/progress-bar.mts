// The rules of the progress bar.
import { EASE, type KitCssPart, MOTION } from './shared.mts';

export const PROGRESS_BAR_PART: KitCssPart = {
  name: 'progress-bar',
  components: ['progress-bar'],
  contexts: [],
  css: `.lw-progress-bar { position: relative; width: 100%; height: 12px; min-width: 0; overflow: hidden; border-radius: var(--lw-radius-full); background: var(--lw-color-surface-container-highest); color: var(--lw-color-on-surface); }
.lw-progress-bar__fill { position: absolute; inset: 0 auto 0 0; border-radius: var(--lw-radius-full); background: var(--lw-color-primary); transition: width ${MOTION.base} ${EASE.out}; }
.lw-progress-bar--indeterminate > .lw-progress-bar__fill { width: 30%; animation: lw-progress-run 1.1s ease-in-out infinite; }
.lw-progress-bar__label { position: absolute; inset: 0; display: grid; place-items: center; font: 700 10px/1 var(--lw-font-sans); font-variant-numeric: tabular-nums; white-space: nowrap; }
/* The same label in the ink of the fill, cut to the width of the fill, so it reads at every value. */
.lw-progress-bar__label--filled { color: var(--lw-color-on-primary); transition: clip-path ${MOTION.base} ${EASE.out}; }
.lw-progress-bar--warn > .lw-progress-bar__fill { background: var(--lw-color-warning); }
.lw-progress-bar--warn > .lw-progress-bar__label--filled { color: var(--lw-color-on-warning); }
@keyframes lw-progress-run { from { transform: translateX(-100%); } to { transform: translateX(334%); } }
@media (prefers-reduced-motion: reduce) {
  .lw-progress-bar__fill, .lw-progress-bar__label--filled { transition: none; }
  .lw-progress-bar--indeterminate > .lw-progress-bar__fill { left: 35%; animation: none; }
}
`,
};
