// The rules of the loading pill.
import { type KitCssPart, RAISED } from './shared.mts';

export const LOADING_PILL_PART: KitCssPart = {
  name: 'loading-pill',
  components: ['loading-pill'],
  contexts: [],
  css: `.lw-loading-pill { box-sizing: border-box; display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 13px 0 11px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-full); background: ${RAISED}; box-shadow: var(--lw-shadow-3); color: var(--lw-color-on-surface); font: 500 13px/1 var(--lw-font-sans); white-space: nowrap; }
`,
};
