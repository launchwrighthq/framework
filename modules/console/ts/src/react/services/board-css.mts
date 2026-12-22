// The CSS of the dashboard board: the grid with its tiles and corner buttons, the marks on the
// title line, and the widget drawer. The grid rules stand here and not in the stylesheet of the
// grid library, which has no cascade layer and paints its own placeholder.
export const BOARD_CSS = `
.lw-console-board { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
/* Each widget carries its gap below its frame. The board takes back the gap of the last one. */
.lw-console-board-grid { position: relative; min-width: 0; margin-bottom: -16px; }
.lw-console-board-grid > .react-grid-layout { position: relative; }
.lw-console-board-grid[data-editing] > .react-grid-layout { min-height: 384px; }
.lw-console-board-item { box-sizing: border-box; padding-bottom: 16px; }
.lw-console-board-item > .lw-console-widget-frame { box-sizing: border-box; height: 100%; overflow: hidden; }
.lw-console-board-item > .lw-console-widget-frame > .lw-console-widget-body { flex: 1; min-height: 0; overflow: auto; }
.lw-console-board-item > .lw-console-widget-frame[data-fit] > .lw-console-widget-body { flex: none; overflow: visible; }
.lw-console-board-item[data-held] { z-index: 3; }
.lw-console-board-item[data-held] > .lw-console-widget-frame { border-color: var(--lw-color-primary); box-shadow: var(--lw-shadow-3); }
.lw-console-board-grid .react-grid-item.resizing, .lw-console-board-grid .react-grid-item.react-draggable-dragging { z-index: 3; }
.lw-console-board-grid .react-grid-placeholder, .lw-console-board-grid .react-grid-item.dropping { visibility: hidden; }
@media (prefers-reduced-motion: no-preference) {
  .lw-console-board-grid[data-editing] .react-grid-item { transition: transform 200ms ease, width 200ms ease, height 200ms ease; }
  .lw-console-board-grid[data-editing] .react-grid-item:is(.resizing, .react-draggable-dragging) { transition: none; }
}
.lw-console-board-corner { position: absolute; right: 6px; bottom: 22px; z-index: 2; display: inline-grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-color-on-surface-variant); cursor: nwse-resize; touch-action: none; }
.lw-console-board-corner[data-cols="1"] { cursor: ns-resize; }
.lw-console-board-corner:hover { background: var(--lw-color-surface-container); color: var(--lw-color-on-surface); }
.lw-console-board-corner:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-console-board-tiles { position: absolute; inset: 0 0 auto; pointer-events: none; }
.lw-console-board-tiles > [data-tile] { position: absolute; box-sizing: border-box; border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container); }
.lw-console-board-tiles > [data-tile="taken"] { border: 1px solid color-mix(in srgb, var(--lw-color-primary) 30%, transparent); background: color-mix(in srgb, var(--lw-color-primary) 15%, transparent); }
.lw-console-board-size { position: absolute; right: 36px; bottom: 24px; z-index: 2; padding: 0 8px; border-radius: 6px; background: var(--lw-color-primary); color: var(--lw-color-on-primary); font: 500 12px/24px var(--lw-font-sans); font-variant-numeric: tabular-nums; white-space: nowrap; pointer-events: none; }
.lw-console-board-tiles > .lw-console-board-size { right: auto; bottom: auto; transform: translate(-100%, -100%); }
.lw-console-board-already { margin: 0; color: var(--lw-color-error); font-size: 13px; }
.lw-console-board-narrow { display: none; }
@media (max-width: 600px) {
  .lw-console-board-wide { display: none; }
  .lw-console-board-narrow { display: inline; }
}
/* The buttons of the board stay on the title line of a phone. The mark of a read-only board stands beside the title. */
@container lw-section-head (width < 480px) {
  .lw-console-title-row:has(.lw-console-board-action) > .lw-section-head__layout { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "line actions" "description description"; }
  .lw-console-title-row:has(.lw-console-board-action) .lw-section-head__actions { margin-top: 0; }
}
@container lw-section-head (width >= 480px) {
  .lw-console-title-row:has(.lw-console-board-readonly) > .lw-section-head__layout { grid-template-columns: auto minmax(0, 1fr); }
  .lw-console-title-row:has(.lw-console-board-readonly) .lw-section-head__actions { justify-content: flex-start; }
  .lw-console-board-owner { margin-left: auto; }
}
.lw-console-board-readonly { display: inline-flex; }
.lw-console-board-readonly > .lw-badge { gap: 4px; }
.lw-console-board-owner { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--lw-color-on-surface-variant); }

.lw-console-drawer { position: fixed; inset: 0 0 0 auto; z-index: 40; display: flex; flex-direction: column; box-sizing: border-box; width: min(448px, 100vw); border-left: 1px solid var(--lw-color-outline-variant); background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); box-shadow: var(--lw-shadow-3); font: 14px/1.5 var(--lw-font-sans); }
@media (prefers-reduced-motion: no-preference) {
  .lw-console-drawer { animation: lw-console-drawer-in 150ms ease-out; }
}
@keyframes lw-console-drawer-in { from { opacity: 0; transform: translateX(8px); } }
.lw-console-drawer-head { display: flex; flex: none; align-items: center; gap: 8px; height: 64px; padding: 0 16px 0 24px; }
.lw-console-drawer-title { flex: 1; min-width: 0; margin: 0; font-size: 18px; font-weight: 500; line-height: 1.25; }
.lw-console-drawer-search { display: grid; flex: none; gap: 12px; padding: 0 24px 12px; }
.lw-console-drawer-list { flex: 1; min-height: 0; padding: 0 24px 24px; overflow-y: auto; }
.lw-console-drawer-list > section { margin-top: 20px; }
.lw-console-drawer-list > section:first-child { margin-top: 8px; }
.lw-console-drawer-list h3 { margin: 0 0 4px; color: var(--lw-color-on-surface-variant); font-size: 12px; font-weight: 500; line-height: 1.5; text-transform: uppercase; }
.lw-console-drawer-list ul { display: grid; gap: 4px; margin: 0 -12px; padding: 0; list-style: none; }
.lw-console-drawer-row { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 6px 12px; border-radius: var(--lw-console-radius); }
.lw-console-drawer-row[draggable="true"] { cursor: grab; }
.lw-console-drawer-row[draggable="true"]:hover { background: var(--lw-color-surface-container); }
.lw-console-drawer-icon { display: inline-grid; flex: none; place-items: center; width: 32px; height: 32px; border-radius: var(--lw-radius-sm); background: var(--lw-color-surface-container); }
.lw-console-drawer-text { display: grid; flex: 1; min-width: 0; }
.lw-console-drawer-text > strong { overflow: hidden; font-weight: 500; line-height: 20px; text-overflow: ellipsis; white-space: nowrap; }
.lw-console-drawer-text > small { color: var(--lw-color-on-surface-variant); font-size: 12px; line-height: 16px; }
.lw-console-drawer-added { display: inline-flex; flex: none; align-items: center; gap: 4px; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-console-drawer-added > svg { color: var(--lw-color-success); }
.lw-console-drawer-card { position: fixed; top: 0; left: -9999px; display: inline-flex; align-items: center; gap: 12px; box-sizing: border-box; width: 220px; height: 48px; padding: 0 16px; border: 1px solid var(--lw-color-primary); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); font-weight: 500; }
`;
