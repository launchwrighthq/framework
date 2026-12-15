/** @jsxImportSource react */
// The Geo card: a world map and the top 8 countries of the first device of each user. The switch
// offers Paying and Net revenue only with `payments` on and `payments.read` held.
import { BarList, useConsole, WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from '@launchwrighthq/console/react';
import { Card, MapSkeleton, Select, ToggleGroup } from '@launchwrighthq/ui/react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { countryLabel, countText, moneyFormat } from './labels.mts';
import { barRows, CardRangeSelect, ListBox, ReadState } from './parts.tsx';
import { useAudienceRead, useCardRange } from './scope.mts';
import type { GeoView } from './wire.mts';

const WorldMap = lazy(() => import('@launchwrighthq/console/world-map'));

type Metric = GeoView['metric'];
const METRICS: ReadonlyArray<{ value: Metric; label: string }> = [
  { value: 'new', label: 'New users' },
  { value: 'paying', label: 'Paying' },
  { value: 'revenue', label: 'Net revenue' },
];
const TOP = 8;

/**
 * The map and the country list of the answer on screen. Its metric is the metric of that answer, so
 * the old figures keep their own label while the answer to a new metric is out.
 */
function GeoFigures({ data, onCurrency }: { data: GeoView | undefined; onCurrency: (c: string) => void }): ReactNode {
  const metric: Metric = data?.metric ?? 'new';
  const format = metric === 'revenue' && data?.currency ? moneyFormat(data.currency) : countText;
  const label = METRICS.find((m) => m.value === metric)?.label ?? 'New users';
  const loading = data === undefined;
  return (
    <div className="lw-audience-geo">
      <Suspense fallback={<MapSkeleton width={WORLD_MAP_WIDTH} height={WORLD_MAP_HEIGHT} />}>
        <WorldMap values={new Map((data?.rows ?? []).map((r) => [r.key, r.value]))} label={`${label} by country`} metric={label} formatValue={format} countryName={countryLabel} loading={loading} />
      </Suspense>
      <div className="lw-audience-geo-list">
        {data !== undefined && metric === 'revenue' && data.currencies.length > 1 ? (
          <Select
            label="Currency"
            options={data.currencies.map((c) => ({ value: c, label: c }))}
            value={data.currency ?? data.currencies[0]}
            onChange={(e) => onCurrency(e.target.value)}
          />
        ) : null}
        <ListBox rows={TOP + 1}>
          <BarList label={`${label} by country`} rows={barRows(data?.rows ?? [], countryLabel)} top={TOP} formatValue={format} loading={loading} loadingRows={TOP + 1} />
        </ListBox>
      </div>
    </div>
  );
}

export function GeoCard(): ReactNode {
  const { me, can } = useConsole();
  const paying = me.modules.includes('payments') && can('payments.read');
  const metrics = paying ? METRICS : METRICS.slice(0, 1);
  const { range, setRange, ranges } = useCardRange();
  const [metric, setMetric] = useState<Metric>('new');
  const [currency, setCurrency] = useState<string | undefined>(undefined);
  const read = useAudienceRead<GeoView>('/audience/geo', { range, metric, ...(metric === 'revenue' ? { currency } : {}) });
  const actions = (
    <>
      {metrics.length > 1 ? (
        <ToggleGroup
          label="Geo metric"
          items={metrics}
          value={metric}
          onChange={(v) => {
            setMetric(METRICS.find((m) => m.value === v)?.value ?? 'new');
            setCurrency(undefined);
          }}
        />
      ) : null}
      <CardRangeSelect card="Geo" value={range} onChange={setRange} ranges={ranges} />
    </>
  );
  return (
    <Card title="Geo" hint="The country of the first device of each user." refreshing={read.refreshing} actions={actions}>
      <ReadState read={read}>{(data) => <GeoFigures data={data} onCurrency={setCurrency} />}</ReadState>
    </Card>
  );
}
