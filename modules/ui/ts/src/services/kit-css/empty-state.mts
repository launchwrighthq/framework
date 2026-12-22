// The rules of the empty state.
import type { KitCssPart } from './shared.mts';

export const EMPTY_STATE_PART: KitCssPart = {
  name: 'empty-state',
  components: ['empty-state'],
  contexts: [],
  css: `.lw-empty-state { display: grid; justify-items: center; gap: 4px; padding: 32px 16px; text-align: center; font: 14px/21px var(--lw-font-sans); color: var(--lw-color-on-surface-variant); }
.lw-empty-state__icon { display: inline-grid; place-items: center; width: 48px; height: 48px; margin-bottom: 8px; border-radius: 50%; background: var(--lw-color-surface-container); color: var(--lw-color-on-surface-variant); }
.lw-empty-state__icon svg { width: 24px; height: 24px; }
.lw-empty-state__code { margin: 0 0 8px; font-size: 48px; font-weight: 700; line-height: 1; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.lw-empty-state__title { margin: 0; font-size: 16px; font-weight: 500; line-height: 22px; color: var(--lw-color-on-surface); }
.lw-empty-state__description { max-width: 384px; margin: 0; }
.lw-empty-state__actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 12px; }
`,
};
