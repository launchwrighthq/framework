// The CSS of the console loading screen and of the route load spinner. `SCREEN_CSS` holds it, and
// `consoleLoaderHtml` puts the same text in index.html, so the static screen and the React screen
// draw one box. Each colour reads the theme first, then the brand splash accent of
// `brand-splash.css`, then a neutral fallback, because index.html can paint before the theme CSS.
// The ring and the status line wait 200 ms: a `data-wait` attribute in React, an animation delay
// in the static screen. The route load fills the content area: the page padding is 20 px more at the
// bottom than at the top, and the margin of -20 px takes that back.
export const LOADER_CSS = `
.lw-console-loader, .lw-console-route-loading { --lw-console-loader-ink: var(--lw-color-on-surface, light-dark(#0a0a0a, #f5f5f5)); --lw-console-loader-accent: var(--lw-color-primary, var(--lw-brand-splash-accent, var(--lw-console-loader-ink))); }
.lw-console-loader { position: fixed; inset: 0; z-index: 1; display: grid; place-items: center; box-sizing: border-box; margin: 0; padding: 24px; overflow: auto; color-scheme: light dark; background: var(--lw-color-surface-container-low, light-dark(#f3f3f3, #1b1b1b)); color: var(--lw-console-loader-ink); font: 15px/1.5 var(--lw-font-sans, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif); -webkit-font-smoothing: antialiased; }
.lw-console-loader-column { display: flex; flex-direction: column; align-items: center; width: min(320px, 100%); text-align: center; }
.lw-console-loader-brand { display: flex; flex-direction: column; align-items: center; gap: 16px; }
.lw-console-loader-mark { display: grid; place-items: center; box-sizing: border-box; width: 64px; height: 64px; border-radius: 16px; background: var(--lw-console-loader-accent); color: var(--lw-color-on-primary, light-dark(#ffffff, #0a0a0a)); font-size: 26px; font-weight: 600; line-height: 1; box-shadow: 0 8px 24px -8px color-mix(in srgb, var(--lw-console-loader-accent) 60%, transparent); }
[data-theme="light"] .lw-console-loader { color-scheme: light; }
[data-theme="dark"] .lw-console-loader { color-scheme: dark; }
img.lw-console-loader-mark { background: none; box-shadow: none; object-fit: contain; }
.lw-console-loader-name { font-size: 20px; font-weight: 600; line-height: 1.3; letter-spacing: -.01em; }
.lw-console-loader-ring { display: block; box-sizing: border-box; width: 40px; height: 40px; margin-top: 32px; border: 4px solid color-mix(in srgb, var(--lw-console-loader-accent) 20%, transparent); border-top-color: var(--lw-console-loader-accent); border-radius: 50%; animation: lw-console-loader-spin .8s linear infinite; }
.lw-console-loader-text { margin: 16px 0 0; font-size: 15px; line-height: 1.5; color: var(--lw-color-on-surface-variant, light-dark(#595959, #c6c6c6)); }
.lw-console-loader-ring, .lw-console-loader-text { transition: opacity 180ms ease-out; }
[data-wait="true"] > .lw-console-loader-ring, [data-wait="true"] > .lw-console-loader-text { opacity: 0; }
.lw-console-loader[data-static] .lw-console-loader-ring { animation: lw-console-loader-spin .8s linear infinite, lw-console-loader-in 180ms ease-out 200ms backwards; }
.lw-console-loader[data-static] .lw-console-loader-text { animation: lw-console-loader-in 180ms ease-out 200ms backwards; }
.lw-console-page:has(> .lw-console-route-loading) { flex: 1; }
.lw-console-route-loading { display: grid; flex: 1; place-content: center; justify-items: center; min-height: 240px; margin-bottom: -20px; font-size: 15px; text-align: center; }
.lw-console-route-loading > .lw-console-loader-ring { margin-top: 0; }
@keyframes lw-console-loader-spin { to { transform: rotate(360deg); } }
@keyframes lw-console-loader-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .lw-console-loader-ring { animation: none; border-color: color-mix(in srgb, var(--lw-console-loader-accent) 35%, transparent); border-top-color: var(--lw-console-loader-accent); }
  .lw-console-loader[data-static] .lw-console-loader-ring { animation: lw-console-loader-in 180ms ease-out 200ms backwards; }
}
`;
