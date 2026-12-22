// The rules of the dialogs module: the confirm and the alert dialog. The dialog box itself is in
// the overlays part.
import type { KitCssPart } from './shared.mts';

export const DIALOGS_PART: KitCssPart = {
  name: 'dialogs',
  components: ['confirm'],
  contexts: [],
  css: `.lw-confirm { display: grid; gap: 16px; }
.lw-confirm__actions { display: flex; justify-content: flex-end; gap: 8px; }
`,
};
