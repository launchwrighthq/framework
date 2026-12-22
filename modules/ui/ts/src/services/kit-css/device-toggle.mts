// The rules of the device toggle.
import { FEEDBACK, FOCUS_RING, type KitCssPart, layer } from './shared.mts';

export const DEVICE_TOGGLE_PART: KitCssPart = {
  name: 'device-toggle',
  components: ['device-toggle'],
  contexts: [],
  css: `.lw-device-toggle { box-sizing: border-box; display: inline-flex; gap: 2px; height: 32px; padding: 1px; border: 1px solid var(--lw-color-outline-variant); border-radius: 10px; }
.lw-device-toggle__item { display: inline-grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--lw-color-on-surface-variant); cursor: pointer; transition: ${FEEDBACK}; }
.lw-device-toggle__item:hover { background: ${layer('hover')}; color: var(--lw-color-on-surface); }
.lw-device-toggle__item:active { background: ${layer('pressed')}; }
.lw-device-toggle__item[aria-pressed="true"] { background: var(--lw-color-surface-container-highest); color: var(--lw-color-on-surface); }
.lw-device-toggle__item:focus-visible ${FOCUS_RING}
.lw-device-toggle__item svg { width: 16px; height: 16px; }
@media (prefers-reduced-motion: reduce) {
  .lw-device-toggle__item { transition: none; }
}
`,
};
