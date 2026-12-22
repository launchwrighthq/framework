/** @jsxImportSource react */
// The Tabs cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Tabs } from '../../../src/react/index.mts';

const items = ['General', 'Billing', 'Team'].map((label) => ({ id: label.toLowerCase(), label, content: () => <input aria-label={label} /> }));

export const cases: Record<string, () => ReactNode> = {
  vertical: () => <Tabs label="Settings" variant="vertical" items={items} />,
  pills: () => <Tabs label="Settings" variant="pills" items={items} />,
  keep: () => <Tabs label="Settings" keepPanels items={items} />,
  drop: () => <Tabs label="Settings" items={items} />,
};
