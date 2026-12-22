/** @jsxImportSource solid-js */
// The LivePill cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { LivePill } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  livePill: () => <LivePill count={15} label="online" />,
  zero: () => <LivePill count={0} label="in checkout" />,
};
