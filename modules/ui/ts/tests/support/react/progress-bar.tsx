/** @jsxImportSource react */
// The ProgressBar cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { ProgressBar } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  progressBar: () => <ProgressBar value={72} label="72%" name="Upload" />,
  over: () => <ProgressBar value={140} label="Full" warn />,
  indeterminate: () => <ProgressBar label="Working" />,
};
