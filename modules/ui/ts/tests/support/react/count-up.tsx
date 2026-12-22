/** @jsxImportSource react */
// The CountUp cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { CountUp } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  countUp: () => <CountUp value={1248} />,
  fromZero: () => <CountUp value={100} fromZero />,
};
