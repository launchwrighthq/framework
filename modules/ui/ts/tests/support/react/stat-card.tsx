/** @jsxImportSource react */
// The StatCard cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { StatCard } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  full: () => <StatCard label="Online" value="128" hint="Now" tip="People with an open page." live action={<a href="/users">Open</a>} secondary={['Web 90', 'App 38']} icon={<svg />} ring chart={<svg />} />,
  plain: () => <StatCard label="Online" value="128" />,
};
