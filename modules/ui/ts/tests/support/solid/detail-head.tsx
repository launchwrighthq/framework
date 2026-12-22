/** @jsxImportSource solid-js */
// The DetailHead cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { DetailHead } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  detailHead: () => <DetailHead title="Northwind Studio" facts={[{ label: 'Owner', value: 'Dana Novak' }]} />,
  copy: () => <DetailHead title="Northwind Studio" facts={[{ label: 'Client ID', value: 'cl_8213', copy: 'cl_8213' }]} />,
};
