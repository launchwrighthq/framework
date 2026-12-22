// The rules of the tooltip, the info tooltip and the overflow text.
import { FOCUS_RING, type KitCssPart } from './shared.mts';

export const TOOLTIP_PART: KitCssPart = {
  name: 'tooltip',
  components: ['tooltip', 'info-tooltip', 'overflow-text'],
  contexts: [],
  css: `.lw-tooltip { position: relative; display: inline-flex; }
.lw-tooltip:has(> .lw-overflow-text) { display: flex; min-width: 0; max-width: 100%; }
.lw-tooltip__bubble {
  position: fixed;
  inset: auto;
  box-sizing: border-box;
  width: max-content;
  max-width: min(256px, calc(100vw - 16px));
  max-height: calc(100vh - 16px);
  overflow: hidden;
  margin: 0;
  padding: 4px 8px;
  border: 0;
  border-radius: 8px;
  background: var(--lw-color-inverse-surface);
  color: var(--lw-color-inverse-on-surface);
  font: 12px/1.4 var(--lw-font-sans);
  text-align: left;
  text-wrap: balance;
  white-space: pre-line;
  overflow-wrap: anywhere;
  pointer-events: none;
  z-index: 40;
}
.lw-overflow-text + .lw-tooltip__bubble { max-width: min(448px, calc(100vw - 16px)); }
.lw-tooltip__bubble[hidden] { display: none; }
.lw-info-tooltip:focus-visible, .lw-overflow-text:focus-visible ${FOCUS_RING}
.lw-info-tooltip {
  display: inline-grid;
  place-items: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: var(--lw-radius-full);
  background: none;
  color: var(--lw-color-on-surface-variant);
  cursor: help;
  vertical-align: middle;
}
.lw-info-tooltip svg { width: 14px; height: 14px; }
.lw-info-tooltip:hover { color: var(--lw-color-on-surface); }
.lw-overflow-text { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`,
};
