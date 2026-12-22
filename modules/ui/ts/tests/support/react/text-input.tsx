/** @jsxImportSource react */
// The Input and Textarea cases. The other kit has the same names.
import { type ReactNode, useState } from 'react';
import { Input, Textarea } from '../../../src/react/index.mts';

function AddonHarness(): ReactNode {
  const [text, setText] = useState('');
  return <Input id="mail" label="Email" value={text} count={4} end={text === '' ? undefined : <i />} onChange={(event) => setText(event.target.value)} />;
}

export const cases: Record<string, () => ReactNode> = {
  addons: () => <Input id="site" label="Site" prefix="https://" suffix=".example" icon={<b />} end={<i />} size="lg" />,
  nativeSize: () => <Input label="Code" size={4} />,
  counted: () => (
    <>
      <Input id="subject" label="Subject" count={5} defaultValue="abc" />
      <Textarea id="notes" label="Notes" count={5} />
    </>
  ),
  addonHarness: () => <AddonHarness />,
};
