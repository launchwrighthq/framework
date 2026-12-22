// The CSS of the filter chips.
export const CHIPS_CSS = `
.lw-console-chips { gap: 2px; }
.lw-console-chips .lw-toggle-group__item { height: 32px; padding: 0 12px; border: 0; border-radius: 10px; background: transparent; box-shadow: none; color: var(--lw-console-ink); font-weight: 500; }
.lw-console-chips .lw-toggle-group__item:hover { background: color-mix(in srgb, var(--lw-color-on-surface) var(--lw-state-hover), transparent); }
.lw-console-chips .lw-toggle-group__item:active { background: color-mix(in srgb, var(--lw-color-on-surface) var(--lw-state-pressed), transparent); }
.lw-console-chips .lw-toggle-group__item--on, .lw-console-chips .lw-toggle-group__item--on:hover { background: var(--lw-color-surface-container-high); color: var(--lw-console-ink); }
.lw-console-chips .lw-toggle-group__item--on:active { background: var(--lw-color-surface-container-highest); }
.lw-console-chip-count { margin-left: 6px; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
`;
