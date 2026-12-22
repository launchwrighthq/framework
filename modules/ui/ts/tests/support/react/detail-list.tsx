/** @jsxImportSource react */
// The DetailList cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { DetailList } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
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
