/** @jsxImportSource solid-js */
// The RadioGroup cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { RadioGroup } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  radios: () => (
    <RadioGroup
      legend="Billing"
      items={[
        { value: 'monthly', label: 'Monthly', hint: '19 EUR a month' },
        { value: 'yearly', label: 'Yearly' },
      ]}
      value=""
      orientation="horizontal"
      error="Choose one."
      onChange={() => undefined}
    />
  ),
};
