import type { ReactNode } from 'react';
import { Chart } from '../compare/Chart.tsx';
import { chartSeries } from '../compare/chart-series.mts';
import { MetricTable } from '../compare/MetricTable.tsx';
import { RowTables } from '../compare/RowTables.tsx';
import type { ExperimentDetail } from '../types.mts';
import { RunLine } from './RunLine.tsx';
import type { RunState } from './use-run.mts';

export interface DataViewProps {
  detail: ExperimentDetail;
  run: RunState;
  toolbar?: ReactNode;
}

/** The metrics of each variant, the charts of `meta.json`, and the first rows of each variant side by side. */
export function DataView({ detail, run, toolbar }: DataViewProps): ReactNode {
  const data = run.loaded.data;
  const marked = detail.experiment.picked ?? [];
  return (
    <div className="lab-view">
      <RunLine state={run} />
      {toolbar}
      {data ? (
        <>
          <div className="lab-metrics-row">
            <MetricTable variants={data.run.variants} metrics={data.run.result.variants} marked={marked} />
            {(detail.meta.charts ?? []).map((chart) => (
              <Chart key={`${chart.kind}:${chart.x}:${chart.y}`} kind={chart.kind} title={chart.y} series={chartSeries(chart, data)} />
            ))}
          </div>
          <h2 className="lab-section-title">The top rows of each variant</h2>
          {data.rows ? <RowTables variants={data.run.variants} rows={data.rows} marked={marked} /> : <p className="lab-muted">This run holds no rows.</p>}
        </>
      ) : null}
    </div>
  );
}
