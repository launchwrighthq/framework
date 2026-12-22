// The rules of the fitted line. The script sets the font size.
import type { KitCssPart } from './shared.mts';

export const FIT_TEXT_PART: KitCssPart = {
  name: 'fit-text',
  components: ['fit-text'],
  contexts: [],
  css: `.lw-fit-text { display: block; box-sizing: border-box; width: 100%; min-width: 0; overflow: hidden; white-space: nowrap; }
`,
};
