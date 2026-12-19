// The styles of a demo console: the banner over the shell and the example grid of the UI elements
// pages. Only a demo build loads them, so `CONSOLE_CSS` stays the same for every other build.
export const DEMO_CSS = `
.lw-console-demo-banner { display: flex; flex-wrap: wrap; gap: 4px 12px; justify-content: center; align-items: center; padding: 8px 16px; background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); font: 13px/1.4 var(--lw-font-sans); text-align: center; }
.lw-console-demo-banner a { color: inherit; font-weight: 600; text-decoration: underline; }
.lw-console-elements { display: grid; gap: 16px; }
.lw-console-elements-presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
.lw-console-elements-preset { display: grid; grid-template-rows: auto 1fr; gap: 8px; min-width: 0; margin: 0; padding: 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container-lowest); }
.lw-console-elements-preset figcaption { color: var(--lw-color-on-surface-variant); font-size: 12px; text-transform: capitalize; }
/* The stage scrolls a wide example, so it clips at its padding edge. 4 px of padding, the width
   of the focus ring, keeps a ring whole; the negative margin keeps the example where it was. */
.lw-console-elements-stage { min-width: 0; overflow: auto; margin: -4px; padding: 4px; }
.lw-console-elements-preset[data-layout="centered"] .lw-console-elements-stage { display: flex; justify-content: center; align-items: center; min-height: 64px; }
`;
