/** @jsxImportSource react */
// The Geo card: a world map and the top 8 countries of the first device of each user. The switch
// offers Paying and Net revenue only with `payments` on and `payments.read` held.
import { BarList, useConsole } from '@launchwrighthq/console/react';
import { Card, Select, ToggleGroup } from '@launchwrighthq/ui/react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { countryLabel, countText, moneyFormat } from './labels.mts';
import { barRows, CardRangeSelect, ReadState } from './parts.tsx';
import { type CardRange, DEFAULT_RANGE, useAudienceRead } from './scope.mts';
import type { GeoView } from './wire.mts';

const WorldMap = lazy(() => import('./world-map.tsx'));

type Metric = GeoView['metric'];
const METRICS: ReadonlyArray<{ value: Metric; label: string }> = [
  { value: 'new', label: 'New users' },
  { value: 'paying', label: 'Paying' },
  { value: 'revenue', label: 'Net revenue' },
];
const TOP = 8;

function GeoFigures({ data, metric, onCurrency }: { data: GeoView; metric: Metric; onCurrency: (c: string) => void }): ReactNode {
  const format = metric === 'revenue' && data.currency !== null ? moneyFormat(data.currency) : countText;
  const label = METRICS.find((m) => m.value === metric)?.label ?? 'New users';
  return (
    <div className="lw-audience-geo">
      <Suspense fallback={<div className="lw-audience-map" aria-busy="true" />}>
        <WorldMap values={new Map(data.rows.map((r) => [r.key, r.value]))} label={`${label} by country`} metric={label} formatValue={format} />
      </Suspense>
      <div className="lw-audience-geo-list">
        {metric === 'revenue' && data.currencies.length > 1 ? (
          <Select
            label="Currency"
            options={data.currencies.map((c) => ({ value: c, label: c }))}
            value={data.currency ?? data.currencies[0]}
            onChange={(e) => onCurrency(e.target.value)}
          />
        ) : null}
        <BarList label={`${label} by country`} rows={barRows(data.rows, countryLabel)} top={TOP} formatValue={format} />
      </div>
    </div>
  );
}

export function GeoCard(): ReactNode {
  const { me, can } = useConsole();
  const paying = me.modules.includes('payments') && can('payments.read');
  const metrics = paying ? METRICS : METRICS.slice(0, 1);
  const [range, setRange] = useState<CardRange>(DEFAULT_RANGE);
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
      <CardRangeSelect card="Geo" value={range} onChange={setRange} />
    </>
  );
  return (
    <Card title="Geo" hint="The country of the first device of each user." actions={actions}>
      <ReadState read={read} rows={8}>
        {(data) => <GeoFigures data={data} metric={metric} onCurrency={setCurrency} />}
      </ReadState>
    </Card>
  );
}
