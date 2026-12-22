// The rules of the desktop frame: a window bar over a page that the component scales.
import type { KitCssPart } from './shared.mts';

export const DESKTOP_FRAME_PART: KitCssPart = {
  name: 'desktop-frame',
  components: ['desktop-frame'],
  contexts: [],
  css: `.lw-desktop-frame { min-width: 0; overflow: hidden; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-lowest); }
.lw-desktop-frame__bar { display: flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; background: var(--lw-color-surface-container); }
.lw-desktop-frame__dot { width: 7px; height: 7px; border-radius: var(--lw-radius-full); background: var(--lw-color-outline); }
.lw-desktop-frame__stage { position: relative; overflow: hidden; }
.lw-desktop-frame__screen { position: absolute; top: 0; left: 0; overflow: hidden; transform-origin: 0 0; background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); font: 14px/1.5 var(--lw-font-sans); }
`,
};
