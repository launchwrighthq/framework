// The rules of the live pill. Its dot is the live dot.
import type { KitCssPart } from './shared.mts';

export const LIVE_PILL_PART: KitCssPart = {
  name: 'live-pill',
  components: ['live-pill'],
  contexts: [],
  css: `.lw-live-pill { box-sizing: border-box; display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 11px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-full); color: var(--lw-color-on-surface-variant); font: 500 13px/1 var(--lw-font-sans); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lw-live-pill--on { color: var(--lw-color-on-surface); }
`,
};
