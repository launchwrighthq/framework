/** @jsxImportSource react */
// The acquisition cards: users by search engine, social network, source or channel. A New and
// Active switch, a range, the ranked rows with an Others row, and a stacked chart per day or hour.
import { BarList } from '@launchwrighthq/console/react';
import { type ChartRow, type ChartSeries, StackedBars } from '@launchwrighthq/console/react/charts';
import { Card, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { bucketLabel, countText, keyLabel } from './labels.mts';
import { barRows, CardRangeSelect, ListBox, ReadState } from './parts.tsx';
import { useAudienceRead, useCardRange } from './scope.mts';
import type { AcquisitionView } from './wire.mts';

export type AcquisitionBy = AcquisitionView['by'];
type Mode = AcquisitionView['mode'];

/** The rows of the list and the series of the chart before the Others row. */
const TOP = 5;
/** The chart colour of each top row; colour 5 (the outline grey) is the Others series. */
const COLORS = [1, 2, 3, 4, 6];
const OTHERS = '__others';

const MODES = [
  { value: 'new', label: 'New' },
  { value: 'active', label: 'Active' },
];

export interface AcquisitionCardProps {
  by: AcquisitionBy;
  title: string;
  hint: string;
  /** The label of the Others row, for example "Other search engines". */
  othersLabel: string;
}

/** The chart rows of the buckets: one value per top key and the sum of every other key. */
export function chartRows(data: AcquisitionView, top: readonly string[]): ChartRow[] {
  const shown = new Set(top);
  return data.buckets.map((b) => {
    const row: ChartRow = { at: b.at };
    for (const key of top) row[key] = b.values[key] ?? 0;
    row[OTHERS] = Object.entries(b.values).reduce((n, [key, v]) => (shown.has(key) ? n : n + v), 0);
    return row;
  });
}

/** The list and the chart of an answer. Before the first answer both draw their placeholder. */
function AcquisitionFigures({ data, title, othersLabel }: { data: AcquisitionView | undefined; title: string; othersLabel: string }): ReactNode {
  const rows = data?.rows ?? [];
  const top = rows.slice(0, TOP).map((r) => r.key);
  const series: ChartSeries[] = top.map((key, i) => ({ key, label: keyLabel(key), color: COLORS[i] ?? 1 }));
  if (rows.length > TOP) series.push({ key: OTHERS, label: othersLabel, color: 5 });
  const grain = data?.grain ?? 'day';
  const per = grain === 'hour' ? 'Per hour' : 'Per day';
  return (
    <>
      <ListBox rows={TOP + 1}>
        <BarList label={title} rows={barRows(rows, keyLabel)} top={TOP} othersLabel={othersLabel} formatValue={countText} loading={data === undefined} loadingRows={TOP + 1} />
      </ListBox>
      <p className="lw-audience-overline">{per}</p>
      <StackedBars
        rows={data === undefined ? [] : chartRows(data, top)}
        series={series}
        label={`${title}, ${per.toLowerCase()}`}
        loading={data === undefined}
        formatValue={countText}
        formatTime={bucketLabel(grain)}
        height={160}
        ticks={{ y: 4, x: 6 }}
      />
    </>
  );
}

/** One acquisition card. Its range and its New or Active choice are its own. */
export function AcquisitionCard({ by, title, hint, othersLabel }: AcquisitionCardProps): ReactNode {
  const { range, setRange, ranges } = useCardRange();
  const [mode, setMode] = useState<Mode>('new');
  const read = useAudienceRead<AcquisitionView>('/audience/acquisition', { range, by, mode });
  return (
    <Card title={title} hint={hint} refreshing={read.refreshing} actions={<CardRangeSelect card={title} value={range} onChange={setRange} ranges={ranges} />}>
      <div className="lw-audience-card-body">
        <ToggleGroup label={`${title}: new or active users`} items={MODES} value={mode} onChange={(v) => setMode(v === 'active' ? 'active' : 'new')} />
        <ReadState read={read}>{(data) => <AcquisitionFigures data={data} title={title} othersLabel={othersLabel} />}</ReadState>
      </div>
    </Card>
  );
}
