// The column counts of the stat strip above the drawer width. The chart CSS holds its cells.
export const STAT_STRIP_CSS = `
@media (min-width: 1025px) {
  .lw-console-stat-strip[data-cells="3"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .lw-console-stat-strip[data-cells="4"] { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .lw-console-stat-strip[data-cells="5"] { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .lw-console-stat-strip[data-cells="6"] { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
`;
