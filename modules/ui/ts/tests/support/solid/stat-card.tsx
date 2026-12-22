/** @jsxImportSource solid-js */
// The StatCard cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { StatCard } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  full: () => <StatCard label="Online" value="128" hint="Now" tip="People with an open page." live action={<a href="/users">Open</a>} secondary={['Web 90', 'App 38']} icon={<svg />} ring chart={<svg />} />,
  plain: () => <StatCard label="Online" value="128" />,
};
