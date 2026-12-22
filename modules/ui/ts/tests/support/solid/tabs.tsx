/** @jsxImportSource solid-js */
// The Tabs cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Tabs } from '../../../src/solid/index.mts';

const items = ['General', 'Billing', 'Team'].map((label) => ({ id: label.toLowerCase(), label, content: () => <input aria-label={label} /> }));

export const cases: Record<string, () => JSX.Element> = {
  vertical: () => <Tabs label="Settings" variant="vertical" items={items} />,
  pills: () => <Tabs label="Settings" variant="pills" items={items} />,
  keep: () => <Tabs label="Settings" keepPanels items={items} />,
  drop: () => <Tabs label="Settings" items={items} />,
};
