// The layout CSS of the broadcast composer. The page renders it in a React `<style>` with an
// `href`, so React puts it in the head once. It reads the `--lw-*` variables of the theme and the
// console classes of the form layout.
export const COMPOSER_CSS = `
.lw-broadcast-sections { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.lw-broadcast-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; min-width: 0; }
.lw-broadcast-row > .lw-input, .lw-broadcast-row > .lw-console-field { flex: 1 1 160px; min-width: 0; }
.lw-broadcast-button-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto; gap: 12px; align-items: start; padding: 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-radius); }
.lw-broadcast-button-row > .lw-button { margin-top: 27px; }
.lw-broadcast-button-empty { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 8px 8px 8px 12px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-radius); color: var(--lw-color-on-surface-variant); }
.lw-broadcast-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.lw-broadcast-reach { display: grid; gap: 2px; justify-items: start; width: fit-content; min-width: 160px; margin: 0; padding: 14px 16px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-radius); }
.lw-broadcast-reach p { margin: 0; }
.lw-broadcast-reach-label { font-size: 12px; color: var(--lw-color-on-surface-variant); }
.lw-broadcast-reach-value { font-size: 24px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--lw-console-ink); }
.lw-broadcast-aside { display: grid; gap: 16px; padding: 20px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-card-radius); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-console-card-shadow); }
.lw-broadcast-aside h2 { margin: 0; font-size: 18px; font-weight: 500; }
.lw-broadcast-summary { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 16px; margin: 0; font-size: 13px; }
.lw-broadcast-summary dt { color: var(--lw-color-on-surface-variant); }
.lw-broadcast-summary dd { margin: 0; overflow-wrap: anywhere; }
`;
