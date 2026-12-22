// The rules of the live dot, which the live pill and the stat card share.
import type { KitCssPart } from './shared.mts';

export const LIVE_DOT_PART: KitCssPart = {
  name: 'live-dot',
  components: ['live-dot'],
  contexts: [],
  css: `.lw-live-dot { position: relative; display: inline-block; flex: none; width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: var(--lw-color-outline); }
.lw-live-dot--on { background: var(--lw-color-success); }
.lw-live-dot--on::after { content: ""; position: absolute; inset: -4px; border-radius: inherit; background: var(--lw-color-success); opacity: 0.25; pointer-events: none; animation: lw-live-pulse 2s ease-out infinite; }
@keyframes lw-live-pulse {
  0% { transform: scale(0.5); opacity: 0.45; }
  70%, 100% { transform: scale(1.15); opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .lw-live-dot--on::after { animation: none; }
}
`,
};
