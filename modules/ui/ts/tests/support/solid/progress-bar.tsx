/** @jsxImportSource solid-js */
// The ProgressBar cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { ProgressBar } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  progressBar: () => <ProgressBar value={72} label="72%" name="Upload" />,
  over: () => <ProgressBar value={140} label="Full" warn />,
  indeterminate: () => <ProgressBar label="Working" />,
};
