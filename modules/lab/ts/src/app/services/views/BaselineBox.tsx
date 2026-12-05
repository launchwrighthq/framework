import { Alert } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { RunRecord } from '../types.mts';

/** Each case that passed in the baseline run and fails now, with its variant. */
export function BaselineBox({ run }: { run: RunRecord }): ReactNode {
  const baseline = run.result.baseline;
  if (!baseline) return null;
  const list = baseline.regressed.map((r) => `${r.case} (${r.variant})`).join(', ');
  return baseline.regressed.length === 0 ? (
    <Alert tone="success">{`Baseline ${baseline.runId}: no case that passed before fails now.`}</Alert>
  ) : (
    <Alert tone="warning">{`Baseline ${baseline.runId}: ${baseline.regressed.length} cases passed before and fail now: ${list}.`}</Alert>
  );
}
