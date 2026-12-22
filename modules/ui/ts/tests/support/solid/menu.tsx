/** @jsxImportSource solid-js */
// The Menu cases. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { Dialog, Menu } from '../../../src/solid/index.mts';
import { log } from '../cases.mts';
import { fullMenu } from '../menu-cases.mts';

function Full(): JSX.Element {
  const [marks, set] = createSignal({ reminders: false, owner: 'dana' });
  return <Menu label="Actions" items={fullMenu(marks(), set)} />;
}

export const cases: Record<string, () => JSX.Element> = {
  full: () => <Full />,
  inDialog: () => (
    <Dialog open onClose={() => log.push('dialog closed')} title="Invoice">
      <Full />
    </Dialog>
  ),
};
