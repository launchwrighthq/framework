/** @jsxImportSource react */
// The Checkbox and Toggle cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Checkbox, Toggle } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  mixed: () => <Checkbox label="All events" indeterminate invalid />,
  toggleInvalid: () => <Toggle label="Reminders" invalid />,
};
