/** @jsxImportSource solid-js */
// The Checkbox and Toggle cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Checkbox, Toggle } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  mixed: () => <Checkbox label="All events" indeterminate invalid />,
  toggleInvalid: () => <Toggle label="Reminders" invalid />,
};
