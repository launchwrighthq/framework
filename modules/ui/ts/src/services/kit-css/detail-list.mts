// The rules of the detail list.
import type { KitCssPart } from './shared.mts';

export const DETAIL_LIST_PART: KitCssPart = {
  name: 'detail-list',
  components: ['detail-list'],
  contexts: [],
  css: `.lw-detail-list { width: 100%; margin: 0; container-type: inline-size; font: 14px/20px var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-detail-list__row { display: grid; grid-template-columns: 140px minmax(0, 1fr); padding: 12px 0; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-detail-list__label { color: var(--lw-color-on-surface-variant); }
.lw-detail-list__value { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.lw-detail-list__value--empty { color: var(--lw-color-on-surface-variant); }
/* A narrow list has no room for two columns: the label sits over its value. */
@container (max-width: 359.98px) {
  .lw-detail-list__row { grid-template-columns: minmax(0, 1fr); row-gap: 2px; }
}
`,
};
