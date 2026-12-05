import { Select } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useLab } from '../context.mts';
import { formatUsd } from '../format.mts';
import type { RunDetail } from '../types.mts';
import type { RunState } from './use-run.mts';

function summary(detail: RunDetail | undefined): string {
  if (!detail) return '';
  const run = detail.run;
  const state = run.finishedAt ? 'Finished.' : 'Running or stopped.';
  const cases = detail.cases ? ` ${detail.cases.length} cases.` : '';
  const cap = run.flags.maxUsd === undefined ? '' : ` of the ${formatUsd(run.flags.maxUsd)} cap`;
  const inputs = Object.entries(run.inputs).map(([path, sha]) => `${path} (sha256 ${sha.slice(0, 4)}...${sha.slice(-2)})`);
  return `${state}${cases} ${formatUsd(run.result.totalUsd)}${cap}.${inputs.length ? ` Input: ${inputs.join(', ')}.` : ''}`;
}

/** The run picker and one line about the run: state, cases, spend against the cap, and inputs. */
export function RunLine({ state }: { state: RunState }): ReactNode {
  const { location } = useLab();
  if (!state.selected) return <p className="lab-muted">No run yet. Start one with lw lab run.</p>;
  return (
    <div className="lab-run-line">
      <Select
        label="Run"
        options={state.runs.map((r) => ({ value: r.id, label: r.id }))}
        value={state.selected}
        onChange={(event) => location.setQuery({ run: event.target.value })}
      />
      <span className="lab-muted">{state.loaded.error ? state.loaded.error.message : summary(state.loaded.data)}</span>
    </div>
  );
}
