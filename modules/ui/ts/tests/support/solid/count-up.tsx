/** @jsxImportSource solid-js */
// The CountUp cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { CountUp } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  countUp: () => <CountUp value={1248} />,
  fromZero: () => <CountUp value={100} fromZero />,
};
