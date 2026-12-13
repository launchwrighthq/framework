/** @jsxImportSource react */
// The acquisition cards: users by search engine, social network, source or channel. A New and
// Active switch, a range, the ranked rows with an Others row, and a stacked chart per day or hour.
import { BarList, type ChartRow, type ChartSeries, StackedBars } from '@launchwrighthq/console/react';
import { Card, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { bucketLabel, countText, keyLabel } from './labels.mts';
import { barRows, CardRangeSelect, ReadState } from './parts.tsx';
import { type CardRange, DEFAULT_RANGE, useAudienceRead } from './scope.mts';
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

function AcquisitionFigures({ data, title, othersLabel }: { data: AcquisitionView; title: string; othersLabel: string }): ReactNode {
  const top = data.rows.slice(0, TOP).map((r) => r.key);
  const series: ChartSeries[] = top.map((key, i) => ({ key, label: keyLabel(key), color: COLORS[i] ?? 1 }));
  if (data.rows.length > TOP) series.push({ key: OTHERS, label: othersLabel, color: 5 });
  const per = data.grain === 'hour' ? 'Per hour' : 'Per day';
  return (
    <>
      <BarList label={title} rows={barRows(data.rows, keyLabel)} top={TOP} othersLabel={othersLabel} formatValue={countText} />
      <p className="lw-audience-overline">{per}</p>
      <StackedBars
        rows={chartRows(data, top)}
        series={series}
        label={`${title}, ${per.toLowerCase()}`}
        formatValue={countText}
        formatTime={bucketLabel(data.grain)}
        height={160}
        ticks={{ y: 4, x: 6 }}
      />
    </>
  );
}

/** One acquisition card. Its range and its New or Active choice are its own. */
export function AcquisitionCard({ by, title, hint, othersLabel }: AcquisitionCardProps): ReactNode {
  const [range, setRange] = useState<CardRange>(DEFAULT_RANGE);
  const [mode, setMode] = useState<Mode>('new');
  const read = useAudienceRead<AcquisitionView>('/audience/acquisition', { range, by, mode });
  return (
    <Card title={title} hint={hint} actions={<CardRangeSelect card={title} value={range} onChange={setRange} />}>
      <div className="lw-audience-card-body">
        <ToggleGroup label={`${title}: new or active users`} items={MODES} value={mode} onChange={(v) => setMode(v === 'active' ? 'active' : 'new')} />
        <ReadState read={read}>{(data) => <AcquisitionFigures data={data} title={title} othersLabel={othersLabel} />}</ReadState>
      </div>
    </Card>
  );
}
