import { ToggleGroup } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { CompareOutputs } from '../compare/CompareOutputs.tsx';
import { MediaBody } from '../compare/MediaBody.tsx';
import { metricNames } from '../compare/metric-names.mts';
import { MetricTable } from '../compare/MetricTable.tsx';
import { useLab } from '../context.mts';
import type { AnswerResults, ExperimentDetail } from '../types.mts';
import { BaselineBox } from './BaselineBox.tsx';
import { CASE_FILTERS, filterCases, openCase, summaryColumns, summaryMetrics } from './model-cases.mts';
import { RunLine } from './RunLine.tsx';
import type { RunState } from './use-run.mts';

export interface ModelViewProps {
  detail: ExperimentDetail;
  run: RunState;
  results: AnswerResults | null;
  toolbar?: ReactNode;
}

/** The summary per variant, the case list with a filter, the outputs of the open case side by side, and the baseline. */
export function ModelView({ detail, run, results, toolbar }: ModelViewProps): ReactNode {
  const { location } = useLab();
  const data = run.loaded.data;
  const filter = location.query.get('cases') ?? 'all';
  const cases = data ? filterCases(data, filter) : [];
  const open = openCase(data, location.query);
  const all = data?.cases ?? [];
  const slug = detail.experiment.slug;
  const fileUrl = (path: string): string => `/lab/files/lab/${slug}/runs/${data?.run.id ?? ''}/${path}`;
  const variantLabel = (id: string): string => {
    const name = detail.experiment.variants.find((v) => v.id === id)?.name;
    return name && name !== id ? `${id}: ${name}` : id;
  };
  return (
    <div className="lab-view">
      <RunLine state={run} />
      {toolbar}
      {data ? (
        <>
          <MetricTable
            layout="rows"
            variants={data.run.variants}
            metrics={summaryMetrics(data, results)}
            names={[...summaryColumns(metricNames(data.run.variants, data.run.result.variants)), ...(results ? ['peopleChose'] : [])]}
            label={variantLabel}
            marked={detail.experiment.picked ?? []}
          />
          <div className="lab-cases-head">
            <h2 className="lab-section-title">Cases</h2>
            <ToggleGroup label="Cases" items={CASE_FILTERS} value={filter} onChange={(value) => location.setQuery({ cases: value === 'all' ? null : value, case: null })} />
            {open ? <span>{`${open.id}, ${all.indexOf(open) + 1} of ${all.length}`}</span> : null}
          </div>
          <ul className="lab-case-list">
            {cases.map((c) => (
              <li key={c.id}>
                <button type="button" aria-current={c.id === open?.id ? 'true' : undefined} onClick={() => location.setQuery({ case: c.id })}>
                  {c.id}
                </button>
              </li>
            ))}
          </ul>
          {open ? (
            <>
              <section className="lab-case-input">
                <h3>Input</h3>
                <MediaBody media="text" value={open.input} label={`Input of ${open.id}`} />
                {open.expected === undefined ? null : (
                  <>
                    <h3>Expected</h3>
                    <MediaBody media="text" value={open.expected} label={`Expected of ${open.id}`} />
                  </>
                )}
              </section>
              <CompareOutputs variants={data.run.variants} outputs={open.outputs} fileUrl={fileUrl} />
            </>
          ) : (
            <p className="lab-muted">No case matches the filter.</p>
          )}
          <BaselineBox run={data.run} />
        </>
      ) : null}
    </div>
  );
}
