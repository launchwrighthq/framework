// The rules of the divider with a label.
import type { KitCssPart } from './shared.mts';

export const DIVIDER_PART: KitCssPart = {
  name: 'divider',
  components: ['divider'],
  contexts: [],
  css: `.lw-divider { display: flex; align-items: center; gap: 12px; width: 100%; min-width: 0; color: var(--lw-color-on-surface-variant); font: 12px/18px var(--lw-font-sans); }
.lw-divider::before, .lw-divider::after { content: ""; flex: 1 1 0; min-width: 12px; height: 1px; background: var(--lw-color-outline-variant); }
.lw-divider--start::before { content: none; }
.lw-divider__label { flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; text-align: center; }
.lw-divider--start > .lw-divider__label { text-align: start; }
`,
};
