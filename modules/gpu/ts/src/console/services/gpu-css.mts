// The layout CSS of the GPU page. The page renders it in a React `<style>` with an `href`, so React
// puts it in the head once. It reads the `--lw-*` variables of the theme and of `CONSOLE_CSS`.
export const GPU_CSS = `
.lw-gpu-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.lw-gpu-figure { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
.lw-gpu-figure small { font-size: 14px; font-weight: 400; letter-spacing: 0; color: var(--lw-color-on-surface-variant); }
.lw-gpu-stats .lw-stat-card__hint { margin-top: 10px; white-space: normal; }
.lw-gpu-bar { display: block; height: 6px; border-radius: var(--lw-radius-full); overflow: hidden; background: color-mix(in srgb, var(--lw-color-on-surface) 10%, transparent); }
.lw-gpu-bar > span { display: block; height: 100%; border-radius: inherit; background: var(--lw-color-on-surface); }
.lw-gpu-bar[data-tone="warning"] > span { background: var(--lw-color-warning); }
.lw-gpu-bar[data-tone="error"] > span { background: var(--lw-color-danger); }
.lw-gpu-use { display: grid; gap: 8px; max-width: 180px; }
.lw-gpu-use-line { display: grid; gap: 7px; }
.lw-gpu-muted { color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-gpu-lines { display: grid; gap: 2px; min-width: 0; }
.lw-gpu-lines > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.lw-console-page .lw-gpu-lines a:not([class]) { font-weight: 600; color: var(--lw-color-on-surface); }
.lw-gpu-wrap { white-space: normal; overflow-wrap: anywhere; }
.lw-gpu-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; }
.lw-gpu-head h2, .lw-gpu-head h3 { margin: 0; font-size: 18px; font-weight: 600; }
.lw-gpu-head h3 { font-size: 16px; }
.lw-gpu-section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-content: start; }
.lw-gpu-columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
.lw-gpu-note { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-gpu-link { all: unset; cursor: pointer; color: var(--lw-color-primary); font-size: 13px; }
.lw-gpu-link:hover { text-decoration: underline; }
.lw-gpu-link:focus-visible { box-shadow: var(--lw-focus-ring); border-radius: var(--lw-radius-sm); }
.lw-gpu-environment .lw-select__label, .lw-gpu-mode .lw-select__label { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.lw-gpu-environment { min-width: 160px; }
.lw-sheet.lw-gpu-sheet { width: min(660px, 100vw); }
.lw-gpu-panel { display: grid; gap: 28px; }
.lw-gpu-mode { min-width: 150px; }
.lw-gpu-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 16px; align-items: start; }
.lw-gpu-field { display: grid; gap: 4px; min-width: 0; }
.lw-gpu-field[data-inherited="true"] :is(.lw-input__field, .lw-select__field) { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface-variant); }
.lw-gpu-source { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--lw-color-on-surface-variant); }
.lw-gpu-source .lw-gpu-link { font-size: 12px; white-space: nowrap; }
.lw-gpu-footer { display: flex; justify-content: flex-end; gap: 8px; padding-top: 16px; border-top: 1px solid var(--lw-color-outline-variant); }
.lw-gpu-title { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.lw-gpu-review { display: grid; gap: 16px; }
.lw-gpu-review > p { margin: 0; color: var(--lw-color-on-surface-variant); }
.lw-gpu-effects { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
.lw-gpu-effects > li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; }
.lw-gpu-effects > li > span { display: grid; gap: 2px; overflow-wrap: anywhere; }
@media (max-width: 1023px) { .lw-gpu-stats, .lw-gpu-columns { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 599px) { .lw-gpu-fields { grid-template-columns: minmax(0, 1fr); } }
`;
