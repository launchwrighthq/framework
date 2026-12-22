/** @jsxImportSource solid-js */
// The PageHeader cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { PageHeader } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  loading: () => <PageHeader title="Users" titleAdornment={<b>Beta</b>} loading loadingLabel="Reading the users" />,
  still: () => <PageHeader title="Users" />,
};
