/** @jsxImportSource react */
// The DetailHead cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { DetailHead } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  detailHead: () => <DetailHead title="Northwind Studio" facts={[{ label: 'Owner', value: 'Dana Novak' }]} />,
  copy: () => <DetailHead title="Northwind Studio" facts={[{ label: 'Client ID', value: 'cl_8213', copy: 'cl_8213' }]} />,
};
