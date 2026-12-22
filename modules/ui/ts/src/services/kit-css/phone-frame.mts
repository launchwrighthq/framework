// The rules of the phone frame. Every size is the size at scale 1: the component scales the device.
import type { KitCssPart } from './shared.mts';

/** Near black in light mode. In dark mode a lighter grey keeps the edge apart from the page. */
const BEZEL = 'light-dark(color-mix(in srgb, var(--lw-color-on-surface) 90%, var(--lw-color-scrim)), var(--lw-color-surface-container-highest))';

export const PHONE_FRAME_PART: KitCssPart = {
  name: 'phone-frame',
  components: ['phone-frame'],
  contexts: [],
  css: `.lw-phone-frame { width: 100%; min-width: 0; }
.lw-phone-frame__stage { position: relative; margin: 0 auto; }
.lw-phone-frame__device { position: absolute; top: 0; left: 0; box-sizing: border-box; padding: 10px; border-radius: 52px; background: ${BEZEL}; transform-origin: 0 0; }
.lw-phone-frame__screen { overflow: hidden; border-radius: 42px; background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); font: 14px/1.5 var(--lw-font-sans); }
.lw-phone-frame__island, .lw-phone-frame__home { position: absolute; left: 50%; transform: translateX(-50%); border-radius: var(--lw-radius-full); pointer-events: none; }
.lw-phone-frame__island { top: 22px; width: 116px; height: 31px; background: ${BEZEL}; }
.lw-phone-frame__home { bottom: 22px; width: 134px; height: 6px; background: var(--lw-color-on-surface); }
`,
};
