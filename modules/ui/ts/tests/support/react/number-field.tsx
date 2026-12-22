/** @jsxImportSource react */
// The NumberField cases. The other kit has the same names.
import { type ReactNode, useState } from 'react';
import { NumberField } from '../../../src/react/index.mts';

function NumberHarness(): ReactNode {
  const [value, setValue] = useState('14');
  return <NumberField id="term" label="Term" value={value} min={1} max={20} onChange={setValue} />;
}

export const cases: Record<string, () => ReactNode> = {
  numberField: () => <NumberField id="term" label="Term" value="14" suffix="days" min={1} max={90} hint="1 to 90." onChange={() => undefined} />,
  atMinimum: () => <NumberField label="Seats" value="1" min={1} onChange={() => undefined} />,
  numberHarness: () => <NumberHarness />,
};
