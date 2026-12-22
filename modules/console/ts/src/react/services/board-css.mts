// The CSS of the dashboard board: the grid of widgets and its edit list.
export const BOARD_CSS = `
.lw-console-board-edit li { display: flex; gap: 8px; align-items: center; }
.lw-console-board { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.lw-console-board-edit { display: grid; gap: 4px; margin: 0; padding: 12px; list-style: none; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); }
.lw-console-board-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
.lw-console-widget { display: flex; flex-direction: column; min-width: 0; }
.lw-console-widget > * { flex: 1; }
.lw-console-span-2 { grid-column: span 2; }
.lw-console-span-3 { grid-column: span 3; }
@media (max-width: 1024px) {
  .lw-console-board-grid { grid-template-columns: minmax(0, 1fr); }
  .lw-console-span-2, .lw-console-span-3 { grid-column: auto; }
}
`;
