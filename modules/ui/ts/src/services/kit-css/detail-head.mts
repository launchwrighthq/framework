// The rules of the detail head.
import type { KitCssPart } from './shared.mts';

export const DETAIL_HEAD_PART: KitCssPart = {
  name: 'detail-head',
  components: ['detail-head'],
  contexts: ['copy-button'],
  css: `.lw-detail-head { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; font: 14px/20px var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-detail-head__titles { flex: 1; min-width: 0; }
.lw-detail-head__title { margin: 0; font-size: 18px; font-weight: 600; line-height: 26px; overflow-wrap: anywhere; }
.lw-detail-head__beside { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 4px; }
.lw-detail-head__action { flex: none; align-self: flex-start; }
.lw-detail-head__facts { display: grid; flex-basis: 100%; gap: 6px; margin: 0; }
.lw-detail-head__fact { display: grid; grid-template-columns: 92px minmax(0, 1fr); }
.lw-detail-head__fact > dt { color: var(--lw-color-on-surface-variant); }
.lw-detail-head__fact > dd { display: flex; align-items: center; gap: 6px; min-width: 0; margin: 0; }
.lw-detail-head__value { min-width: 0; overflow-wrap: anywhere; }
.lw-detail-head__value--copy { font: 12px/20px var(--lw-font-mono); }
/* The icon alone. The words of the button stay in the page as its accessible name. */
.lw-detail-head__fact .lw-copy-button { width: 24px; height: 24px; margin: -2px 0; padding: 0; gap: 0; border-color: transparent; border-radius: 8px; color: var(--lw-color-on-surface-variant); font-size: 0; }
.lw-detail-head__fact .lw-copy-button svg { width: 14px; height: 14px; }
.lw-detail-head__fact .lw-copy-button--copied { color: var(--lw-color-success); }
`,
};
