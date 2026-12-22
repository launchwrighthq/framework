/** @jsxImportSource react */
// The Input and Textarea cases. The other kit has the same names.
import { type ReactNode, useState } from 'react';
import { Input, Textarea } from '../../../src/react/index.mts';

function AddonHarness(): ReactNode {
  const [text, setText] = useState('');
  return <Input id="mail" label="Email" value={text} count={4} end={text === '' ? undefined : <i />} onChange={(event) => setText(event.target.value)} />;
}

function OwnedSearch(): ReactNode {
  const [text, setText] = useState('tea');
  return (
    <>
      <Input id="owned" label="Search" type="search" value={text} onChange={(event) => setText(event.target.value)} />
      <output>{text}</output>
    </>
  );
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
  ownedSearch: () => <OwnedSearch />,
  search: () => (
    <>
      <Input id="free" label="Search" type="search" defaultValue="tea" />
      <Input id="empty" label="Search" type="search" />
      <Input id="off" label="Search" type="search" defaultValue="tea" disabled />
    </>
  ),
  autoGrow: () => <Textarea id="grow" label="Notes" autoGrow maxRows={3} />,
};
