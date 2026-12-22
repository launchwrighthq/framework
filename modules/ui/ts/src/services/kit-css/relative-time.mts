// The rules of the relative time.
import type { KitCssPart } from './shared.mts';

export const RELATIVE_TIME_PART: KitCssPart = {
  name: 'relative-time',
  components: ['relative-time'],
  contexts: [],
  css: `.lw-relative-time { white-space: nowrap; font-variant-numeric: tabular-nums; }
`,
};
