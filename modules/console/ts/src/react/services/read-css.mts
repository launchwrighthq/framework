// The CSS of the parts that show a read: the failure banner, the failure beside a field, the refresh
// icon and the breadcrumb links of the header, the row menu states and the cells that open or explain.
export const READ_CSS = `
.lw-console-failure-detail { font-size: 13px; overflow-wrap: anywhere; }
.lw-console-read-failure { display: flex; flex-wrap: wrap; gap: 0 8px; align-items: center; min-height: 20px; margin: 0; color: var(--lw-color-danger); font: 14px/20px var(--lw-font-sans); }
.lw-console-read-failure > button { padding: 0; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; font-weight: 500; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.lw-console-read-failure > button:hover { text-decoration-thickness: 2px; }
.lw-console-read-failure > button:active { opacity: .7; }
.lw-console-read-failure > button:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-crumbs a { color: inherit; text-decoration: none; border-radius: 4px; }
.lw-console-crumbs a:hover { color: var(--lw-color-on-surface); text-decoration: underline; text-underline-offset: 2px; }
.lw-console-crumbs a:focus-visible { outline: 2px solid var(--lw-color-primary); outline-offset: -2px; }
.lw-console-refresh[data-turning="true"] .lw-console-icon { animation: lw-console-refresh .8s linear infinite; }
@keyframes lw-console-refresh { to { transform: rotate(360deg); } }
.lw-console-row-actions[aria-busy="true"] .lw-menu__trigger { opacity: .5; cursor: progress; }
.lw-console-menu-tip { display: block; max-width: 240px; color: var(--lw-color-on-surface-variant); font-size: 12px; line-height: 16px; white-space: normal; }
.lw-console-cell-open { min-width: 0; padding: 0; overflow: hidden; border: 0; border-radius: 4px; background: none; color: var(--lw-color-primary); font: inherit; text-align: left; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.lw-console-cell-open:hover { text-decoration: underline; text-underline-offset: 2px; }
.lw-console-cell-open:active { opacity: .7; }
.lw-console-cell-open:focus-visible { outline: 2px solid var(--lw-color-primary); outline-offset: -2px; }
.lw-console-table td.lw-console-cell-end { text-align: right; }
.lw-console-cell-tags { display: flex; gap: 4px; min-width: 0; overflow: hidden; }
.lw-console-cell-detail > [tabindex] { text-decoration: underline dotted var(--lw-color-outline); text-underline-offset: 3px; }
@media (prefers-reduced-motion: reduce) { .lw-console-refresh[data-turning="true"] .lw-console-icon { animation: none; } }
`;
