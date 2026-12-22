// The skeleton and the one shimmer of every loading placeholder. The display and the placeholder
// modules both import it, so the keyframes exist once.
import type { KitCssPart } from './shared.mts';

export const SKELETON_PART: KitCssPart = {
  name: 'skeleton',
  components: ['skeleton'],
  contexts: ['chart-skeleton', 'map-skeleton'],
  css: `.lw-skeleton {
  display: block;
  height: 1em;
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-highest);
}
.lw-skeleton--circle { border-radius: var(--lw-radius-full); }
/* The one shimmer of every loading placeholder. */
.lw-skeleton, .lw-chart-skeleton__ghost, .lw-chart-skeleton__swatch, .lw-map-skeleton__land { animation: lw-shimmer 1.4s ease-in-out infinite; }
@keyframes lw-shimmer { 50% { opacity: 0.5; } }
@media (prefers-reduced-motion: reduce) {
  .lw-skeleton, .lw-chart-skeleton__ghost, .lw-chart-skeleton__swatch, .lw-map-skeleton__land { animation: none; }
}
`,
};
