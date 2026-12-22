// The rules of the list group.
import type { KitCssPart } from './shared.mts';

export const LIST_GROUP_PART: KitCssPart = {
  name: 'list-group',
  components: ['list-group'],
  contexts: [],
  css: `.lw-list-group { margin: 0; padding: 0; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); list-style: none; font: 14px/20px var(--lw-font-sans); color: var(--lw-color-on-surface); overflow: hidden; }
.lw-list-group__item { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 44px; padding: 8px 12px; }
.lw-list-group__item + .lw-list-group__item { border-top: 1px solid var(--lw-color-outline-variant); }
.lw-list-group__item--selected { background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); }
.lw-list-group__start { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.lw-list-group__end { min-width: 0; text-align: end; font-variant-numeric: tabular-nums; }
`,
};
