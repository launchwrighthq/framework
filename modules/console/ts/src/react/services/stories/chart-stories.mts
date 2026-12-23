// The stories of the charts, the figures and the map, in the order of the Kit section.
import type { Story } from '@launchwrighthq/ui/stories';
import { barListStories } from './bar-list.stories.tsx';
import { chartFrameStories } from './chart-frame.stories.tsx';
import { compareStories } from './compare.stories.tsx';
import { counterGroupStories } from './counter-group.stories.tsx';
import { funnelChartStories } from './funnel-chart.stories.tsx';
import { rangeSelectStories } from './range-select.stories.tsx';
import { stackedBarsStories } from './stacked-bars.stories.tsx';
import { statStripStories } from './stat-strip.stories.tsx';
import { timeSeriesStories } from './time-series.stories.tsx';
import { worldMapStories } from './world-map.stories.tsx';

export const chartStories: readonly Story[] = [
  ...statStripStories,
  ...counterGroupStories,
  ...compareStories,
  ...rangeSelectStories,
  ...barListStories,
  ...timeSeriesStories,
  ...stackedBarsStories,
  ...funnelChartStories,
  ...worldMapStories,
  ...chartFrameStories,
];
