/** @jsxImportSource solid-js */
// The DetailList cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { DetailList } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  detailList: () => <DetailList items={[{ label: 'Owner', value: 'Dana Novak' }]} />,
  empty: () => (
    <DetailList
      items={[
        { label: 'Phone', value: '' },
        { label: 'Orders', value: 0 },
        { label: 'City', value: null },
      ]}
    />
  ),
};
