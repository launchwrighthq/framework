/** @jsxImportSource react */
// The LivePill cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { LivePill } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  livePill: () => <LivePill count={15} label="online" />,
  zero: () => <LivePill count={0} label="in checkout" />,
};
