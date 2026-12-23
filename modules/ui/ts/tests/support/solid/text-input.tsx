/** @jsxImportSource solid-js */
// The Input and Textarea cases. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { Input, Textarea } from '../../../src/solid/index.mts';

function AddonHarness(): JSX.Element {
  const [text, setText] = createSignal('');
  return <Input id="mail" label="Email" value={text()} count={4} end={text() === '' ? undefined : <i />} onInput={(event) => setText(event.currentTarget.value)} />;
}

function OwnedSearch(): JSX.Element {
  const [text, setText] = createSignal('tea');
  return (
    <>
      <Input id="owned" label="Search" type="search" value={text()} onInput={(event) => setText(event.currentTarget.value)} />
      <output>{text()}</output>
    </>
  );
}

export const cases: Record<string, () => JSX.Element> = {
  addons: () => <Input id="site" label="Site" prefix="https://" suffix=".example" icon={<b />} end={<i />} size="lg" />,
  nativeSize: () => <Input label="Code" size={4} />,
  counted: () => (
    <>
      <Input id="subject" label="Subject" count={5} value="abc" />
      <Textarea id="notes" label="Notes" count={5} />
    </>
  ),
  addonHarness: () => <AddonHarness />,
  ownedSearch: () => <OwnedSearch />,
  search: () => (
    <>
      <Input id="free" label="Search" type="search" value="tea" />
      <Input id="empty" label="Search" type="search" />
      <Input id="off" label="Search" type="search" value="tea" disabled />
    </>
  ),
  autoGrow: () => <Textarea id="grow" label="Notes" autoGrow maxRows={3} />,
};
