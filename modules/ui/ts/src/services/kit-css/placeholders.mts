// The rules of the placeholders module: one loading placeholder per content shape, each at the
// size of the content it stands for. The skeleton part runs their shimmer, and it loads first:
// the sizes here override the height of a `.lw-skeleton` bar at equal specificity.
import type { KitCssPart } from './shared.mts';

export const PLACEHOLDERS_PART: KitCssPart = {
  name: 'placeholders',
  components: ['table-skeleton', 'list-skeleton', 'chart-skeleton', 'map-skeleton', 'block-skeleton'],
  contexts: ['skeleton'],
  css: `.lw-table-skeleton { pointer-events: none; }
.lw-table-skeleton__cell { height: 44px; vertical-align: middle; }
.lw-table-skeleton__bar { width: 60%; height: 12px; }
.lw-table-skeleton__cell--end .lw-table-skeleton__bar { margin-left: auto; }
.lw-list-skeleton { display: grid; gap: 12px; }
.lw-list-skeleton__row { display: grid; grid-template-columns: minmax(0, 1fr) 72px; grid-template-rows: 21px 6px; row-gap: 6px; column-gap: 16px; align-items: center; }
.lw-list-skeleton__label, .lw-list-skeleton__value { height: 10px; }
.lw-list-skeleton__track { grid-column: 1 / -1; height: 6px; border-radius: var(--lw-radius-full); background: var(--lw-color-surface-container); }
.lw-chart-skeleton { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.lw-chart-skeleton__plot { position: relative; box-sizing: border-box; }
.lw-chart-skeleton__grid, .lw-chart-skeleton__marks { position: absolute; top: 16px; right: 0; bottom: 20px; left: 48px; }
.lw-chart-skeleton__grid { display: flex; flex-direction: column; justify-content: space-between; }
.lw-chart-skeleton__line { position: relative; height: 0; border-top: 1px dashed var(--lw-color-outline-variant); }
.lw-chart-skeleton__grid .lw-chart-skeleton__tick { position: absolute; top: -4px; left: -40px; width: 24px; }
.lw-chart-skeleton__tick { height: 8px; }
.lw-chart-skeleton__marks { display: flex; align-items: flex-end; gap: 3px; width: auto; height: auto; overflow: visible; }
svg.lw-chart-skeleton__marks { width: calc(100% - 48px); height: calc(100% - 36px); }
span.lw-chart-skeleton__ghost { flex: 1; min-width: 0; border-radius: 2px 2px 0 0; background: var(--lw-color-surface-container-high); }
path.lw-chart-skeleton__ghost { stroke: var(--lw-color-surface-container-highest); stroke-width: 2; }
polygon.lw-chart-skeleton__ghost { fill: var(--lw-color-surface-container-high); }
.lw-chart-skeleton--funnel .lw-chart-skeleton__marks, .lw-chart-skeleton--spark .lw-chart-skeleton__marks { top: 0; bottom: 0; left: 0; width: 100%; height: 100%; }
.lw-chart-skeleton__ticks { position: absolute; right: 0; bottom: 0; left: 48px; display: flex; justify-content: space-around; }
.lw-chart-skeleton__ticks .lw-chart-skeleton__tick { width: 36px; }
.lw-chart-skeleton__legend { display: flex; flex-wrap: wrap; gap: 8px 16px; min-height: 18px; align-items: center; }
.lw-chart-skeleton__chip { display: inline-flex; gap: 6px; align-items: center; }
.lw-chart-skeleton__chip .lw-skeleton { width: 52px; height: 9px; }
.lw-chart-skeleton__swatch { width: 10px; height: 10px; border-radius: 2px; background: var(--lw-color-surface-container-high); }
.lw-chart-skeleton--funnel .lw-chart-skeleton__legend { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 4px; }
.lw-chart-skeleton--funnel .lw-chart-skeleton__chip { flex-direction: column; align-items: flex-start; gap: 0; min-height: 67px; justify-content: space-around; }
.lw-chart-skeleton--funnel .lw-chart-skeleton__swatch { display: none; }
.lw-map-skeleton { min-width: 0; }
.lw-map-skeleton__svg { display: block; width: 100%; height: auto; }
.lw-map-skeleton__land { fill: var(--lw-color-surface-container-high); stroke: var(--lw-color-surface-container-lowest); stroke-width: 0.5; }
.lw-block-skeleton { min-width: 0; }
.lw-block-skeleton__block { width: 100%; }
`,
};
