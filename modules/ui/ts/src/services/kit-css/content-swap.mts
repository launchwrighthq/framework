// The rules of the content swap. The times match the timers of machines/swap.mts.
import type { KitCssPart } from './shared.mts';

export const CONTENT_SWAP_PART: KitCssPart = {
  name: 'content-swap',
  components: ['content-swap'],
  contexts: [],
  css: `.lw-content-swap { box-sizing: border-box; min-width: 0; }
.lw-content-swap[data-swap="out"] > .lw-content-swap__content { opacity: 0; transition: opacity 120ms var(--lw-ease, ease); }
.lw-content-swap[data-swap="in"] > .lw-content-swap__content, .lw-content-swap__placeholder { animation: lw-content-swap-in 200ms var(--lw-ease-out, ease-out); }
@keyframes lw-content-swap-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .lw-content-swap[data-swap="out"] > .lw-content-swap__content { transition: none; }
  .lw-content-swap[data-swap="in"] > .lw-content-swap__content, .lw-content-swap__placeholder { animation: none; }
}
`,
};
