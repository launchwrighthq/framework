// The stacked bars of the new users per day, in a chunk of its own with the chart library.
import type { ReactNode } from 'react';
import { type ChartSeries, StackedBars } from '../../react/services/charts.tsx';
import type { AcquisitionView } from './user-figures.tsx';

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** One bar per day, with one segment per source. */
export default function NewUsersStack({ data }: { data: AcquisitionView | undefined }): ReactNode {
  const series: ChartSeries[] = (data?.rows ?? []).map((r) => ({ key: r.key, label: r.key }));
  const rows = (data?.buckets ?? []).map((b) => ({ at: b.at, ...b.values }));
  return <StackedBars label="New users per day by source" rows={rows} series={series} loading={data === undefined} formatTime={(at) => DAY.format(new Date(at))} ticks={{ y: 4, x: 5 }} />;
}
