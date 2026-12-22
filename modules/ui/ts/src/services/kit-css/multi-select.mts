// The rules of the multi-select. The field and its list are in the select and searchable select parts.
import type { KitCssPart } from './shared.mts';

export const MULTI_SELECT_PART: KitCssPart = {
  name: 'multi-select',
  components: ['multi-select'],
  contexts: [],
  css: `.lw-multi-select { min-width: 160px; }
`,
};
