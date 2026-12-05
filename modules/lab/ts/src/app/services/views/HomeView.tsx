import { Alert, ToggleGroup } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useLab } from '../context.mts';
import { nestRounds } from '../order.mts';
import type { ExperimentSummary } from '../types.mts';
import { HomeRow } from './HomeRow.tsx';

const TYPES = ['all', 'ui', 'data', 'model', 'review'].map((value) => ({ value, label: value === 'all' ? 'All' : value }));
const STATUSES = [
  { value: 'active', label: 'Open and picked' },
  { value: 'all', label: 'All' },
  { value: 'shipped', label: 'Shipped' },
  { value: 'dropped', label: 'Dropped' },
];

export interface HomeViewProps {
  experiments: readonly ExperimentSummary[];
  error: Error | null;
}

function matches(e: ExperimentSummary, type: string, status: string): boolean {
  if (e.fault) return true;
  if (type !== 'all' && e.type !== type) return false;
  if (status === 'active') return e.status === 'open' || e.status === 'picked';
  return status === 'all' || e.status === status;
}

/** The list of every experiment, with the type and status filters in the query string. */
export function HomeView({ experiments, error }: HomeViewProps): ReactNode {
  const { location } = useLab();
  const type = location.query.get('type') ?? 'all';
  const status = location.query.get('status') ?? 'all';
  const rows = nestRounds(experiments.filter((e) => matches(e, type, status)));
  return (
    <div className="lab-page">
      <header className="lab-page-head">
        <h1>Experiments</h1>
        <p className="lab-muted">{`${experiments.length} experiments in lab/. Open first, then the newest change.`}</p>
      </header>
      {error ? <Alert tone="error" title="The list did not load">{error.message}</Alert> : null}
      <div className="lab-filters">
        <span className="lab-filter-label">Type</span>
        <ToggleGroup label="Type" items={TYPES} value={type} onChange={(value) => location.setQuery({ type: value === 'all' ? null : value })} />
        <span className="lab-filter-label">Status</span>
        <ToggleGroup label="Status" items={STATUSES} value={status} onChange={(value) => location.setQuery({ status: value === 'all' ? null : value })} />
      </div>
      <div className="lab-scroll-x">
        <table className="lab-table">
          <thead>
            <tr>
              <th scope="col">Experiment</th>
              <th scope="col">Type</th>
              <th scope="col">Status</th>
              <th scope="col">Variants</th>
              <th scope="col">Pick or reason</th>
              <th scope="col">Answers</th>
              <th scope="col">Spent</th>
              <th scope="col">Last change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <HomeRow key={row.experiment.slug} row={row} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="lab-muted">Nothing is dated by hand. Last change comes from git.</p>
    </div>
  );
}
