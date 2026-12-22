// The rules of the reason dialog. The dialog box itself is in the dialog part.
import type { KitCssPart } from './shared.mts';

export const REASON_PART: KitCssPart = {
  name: 'reason',
  components: ['reason'],
  contexts: [],
  css: `.lw-reason { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
/* The footer of the dialog brings its own space, so it takes back part of the grid gap. */
.lw-reason__actions { margin-top: -8px; }
`,
};
