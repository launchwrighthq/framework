// The rules of the separator.
import type { KitCssPart } from './shared.mts';

export const SEPARATOR_PART: KitCssPart = {
  name: 'separator',
  components: ['separator'],
  contexts: [],
  css: `.lw-separator { flex: none; background: var(--lw-color-outline-variant); }
.lw-separator--horizontal { width: 100%; height: 1px; }
.lw-separator--vertical { align-self: stretch; width: 1px; min-height: 18px; }
`,
};
