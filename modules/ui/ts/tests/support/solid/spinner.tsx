/** @jsxImportSource solid-js */
// The Spinner cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Spinner } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  small: () => <Spinner size="sm" label="Saving" />,
  medium: () => <Spinner />,
};
