/** @jsxImportSource react */
// The PageHeader cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { PageHeader } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  loading: () => <PageHeader title="Users" titleAdornment={<b>Beta</b>} loading loadingLabel="Reading the users" />,
  still: () => <PageHeader title="Users" />,
};
