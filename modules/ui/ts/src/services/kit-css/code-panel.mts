// The rules of the code panel. Its tab row is the tab list of Tabs in the size of the head.
import type { KitCssPart } from './shared.mts';

export const CODE_PANEL_PART: KitCssPart = {
  name: 'code-panel',
  components: ['code-panel'],
  contexts: ['tabs', 'copy-button'],
  css: `.lw-code-panel { min-width: 0; margin: 0; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); overflow: hidden; }
.lw-code-panel__header { display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 40px; box-sizing: border-box; padding: 0 8px 0 14px; border-bottom: 1px solid var(--lw-color-outline-variant); background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); font: 500 13px/1.4 var(--lw-font-sans); }
.lw-code-panel__header > .lw-copy-button:last-child { height: 28px; padding: 0 9px; border-radius: 8px; font-size: 13px; }
.lw-code-panel__header > .lw-copy-button svg { width: 14px; height: 14px; }
.lw-code-panel__header:has(> .lw-tabs) { padding-left: 12px; }
.lw-code-panel__header > .lw-tabs { flex: 1; min-width: 0; }
.lw-code-panel__header .lw-tabs__list { border-bottom: 0; }
.lw-code-panel__header .lw-tabs__tab { height: 40px; padding: 0 8px; font-size: 13px; }
.lw-code-panel__header .lw-tabs__scroll { height: 40px; }
.lw-code-panel__code { margin: 0; padding: 14px; overflow: auto; background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); font: 13px/22px var(--lw-font-mono); }
.lw-code-panel__code:focus-visible { outline: none; box-shadow: inset 0 0 0 1px var(--lw-color-primary), inset 0 0 0 4px color-mix(in srgb, var(--lw-color-primary) 25%, transparent); }
`,
};
