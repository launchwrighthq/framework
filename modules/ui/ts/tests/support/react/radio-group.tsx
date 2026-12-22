/** @jsxImportSource react */
// The RadioGroup cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { RadioGroup } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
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
