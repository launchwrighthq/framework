// The CSS of the screens outside the shell: sign-in, status and loading.
import { LOADER_CSS } from './loader-css.mts';

export const SCREEN_CSS = `
.lw-console-screen { display: flex; justify-content: center; align-items: flex-start; min-height: 100vh; padding: max(48px, 12vh) 24px 48px; background: var(--lw-color-surface-container-low); color: var(--lw-color-on-surface); font: 14px/1.5 var(--lw-font-sans); -webkit-font-smoothing: antialiased; }
.lw-console-screen-column { display: flex; flex-direction: column; gap: 24px; width: min(400px, 100%); }
.lw-console-screen-brand { display: flex; gap: 10px; align-items: center; justify-content: center; font-size: 18px; font-weight: 600; }
.lw-console-screen-brand .lw-console-mark { width: 40px; height: 40px; border-radius: var(--lw-radius-md); background: var(--lw-color-primary); color: var(--lw-color-on-primary); font-size: 17px; }
.lw-console-screen-brand .lw-console-mark[data-logo="true"] { background: none; }
.lw-console-screen-card { display: flex; flex-direction: column; gap: 20px; padding: 32px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-lg); background: var(--lw-color-surface-container-lowest); box-shadow: 0 1px 3px color-mix(in srgb, var(--lw-color-shadow) 8%, transparent); }
.lw-console-screen-head { display: grid; gap: 6px; }
.lw-console-screen-title { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.3; letter-spacing: -.01em; }
.lw-console-screen-text { margin: 0; color: var(--lw-color-on-surface-variant); }
.lw-console-screen-form { display: flex; flex-direction: column; gap: 16px; }
.lw-console-screen-form > .lw-button { width: 100%; height: 40px; margin-top: 4px; }
.lw-console-screen-links { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.lw-console-screen-code .lw-input__field { height: 44px; font: 500 18px/1 var(--lw-font-mono); letter-spacing: .3em; text-align: center; }
.lw-console-screen-message { align-items: center; gap: 12px; text-align: center; }
.lw-console-screen-icon { display: inline-grid; place-items: center; width: 48px; height: 48px; border-radius: var(--lw-radius-md); background: color-mix(in srgb, var(--lw-color-primary) 10%, transparent); color: var(--lw-color-primary); }
.lw-console-screen-message[role="alert"] .lw-console-screen-icon { background: color-mix(in srgb, var(--lw-color-danger) 10%, transparent); color: var(--lw-color-danger); }
.lw-console-screen-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: center; margin-top: 8px; }
@media (max-width: 480px) {
  .lw-console-screen { padding: 40px 16px; }
  .lw-console-screen-card { padding: 24px 20px; }
}
${LOADER_CSS}`;
