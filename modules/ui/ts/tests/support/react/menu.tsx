/** @jsxImportSource react */
// The Menu cases. The other kit has the same names.
import { type ReactNode, useState } from 'react';
import { Dialog, Menu } from '../../../src/react/index.mts';
import { log } from '../cases.mts';
import { fullMenu } from '../menu-cases.mts';

function Full(): ReactNode {
  const [marks, set] = useState({ reminders: false, owner: 'dana' });
  return <Menu label="Actions" items={fullMenu(marks, set)} />;
}

export const cases: Record<string, () => ReactNode> = {
  full: () => <Full />,
  inDialog: () => (
    <Dialog open onClose={() => log.push('dialog closed')} title="Invoice">
      <Full />
    </Dialog>
  ),
};
