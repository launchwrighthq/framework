// The CSS of the date field and its calendar.
export const DATE_FIELD_CSS = `
.lw-console-date-field { display: grid; gap: 6px; min-width: 0; }
.lw-console-date-label { font-weight: 500; }
.lw-console-date-trigger { display: inline-flex; gap: 8px; align-items: center; width: 100%; height: 36px; padding: 0 12px; border: 1px solid var(--lw-console-input-line); border-radius: var(--lw-console-radius); background: var(--lw-color-surface-container-lowest); color: var(--lw-console-ink); font: inherit; text-align: left; cursor: pointer; }
.lw-console-date-trigger [data-empty="true"] { color: var(--lw-color-on-surface-variant); }
.lw-console-calendar { display: grid; gap: 8px; width: 264px; }
.lw-console-calendar-head { display: flex; align-items: center; justify-content: space-between; font-weight: 500; }
.lw-console-calendar-head .lw-console-icon-button { width: 32px; height: 32px; }
.lw-console-calendar-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
.lw-console-calendar-weekday { display: grid; place-items: center; height: 28px; font-size: 12px; color: var(--lw-color-on-surface-variant); }
.lw-console-calendar-day { height: 34px; border: 0; border-radius: 10px; background: transparent; color: var(--lw-console-ink); font: inherit; font-variant-numeric: tabular-nums; cursor: pointer; }
.lw-console-calendar-day[data-out="true"] { color: var(--lw-color-outline); }
.lw-console-calendar-day:hover { background: var(--lw-color-surface-container); }
.lw-console-calendar-day:active { background: var(--lw-color-surface-container-high); }
.lw-console-calendar-day[aria-pressed="true"] { background: var(--lw-color-primary); color: var(--lw-color-on-primary); }
.lw-console-calendar-day:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-date-time { display: flex; gap: 6px; align-items: end; margin-top: 8px; }
.lw-console-date-time .lw-select__label { font-size: 12px; }
.lw-console-date-actions { display: flex; gap: 8px; justify-content: space-between; margin-top: 8px; }
`;
