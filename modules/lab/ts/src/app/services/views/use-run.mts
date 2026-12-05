import { useLab } from '../context.mts';
import type { ExperimentDetail, RunDetail, RunSummary } from '../types.mts';
import { type Loaded, useLoad } from '../use-load.mts';

export interface RunState {
  /** Every run, the newest first. */
  runs: RunSummary[];
  /** The run of the query key `run`, else the newest. Null when the experiment has no run. */
  selected: string | null;
  loaded: Loaded<RunDetail>;
}

export function newestFirst(runs: readonly RunSummary[]): RunSummary[] {
  return [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function useRun(detail: ExperimentDetail): RunState {
  const { api, location } = useLab();
  const runs = newestFirst(detail.runs);
  const asked = location.query.get('run');
  const selected = runs.find((r) => r.id === asked)?.id ?? runs[0]?.id ?? null;
  const slug = detail.experiment.slug;
  const loaded = useLoad(selected ? () => api.run(slug, selected) : null, [api, slug, selected]);
  return { runs, selected, loaded };
}
