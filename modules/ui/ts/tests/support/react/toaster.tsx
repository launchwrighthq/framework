/** @jsxImportSource react */
// The Toaster cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Dialog, Popover, Toaster } from '../../../src/react/index.mts';
import { toasterCase } from '../toaster.mts';

export const cases: Record<string, () => ReactNode> = {
  toaster: () => <Toaster store={toasterCase.store} />,
  overDialog: () => (
    <>
      <Dialog open title="Edit" onClose={() => toasterCase.closed.push('dialog')}>
        <input id="name" />
      </Dialog>
      <Toaster store={toasterCase.store} />
    </>
  ),
  overPopover: () => (
    <>
      <Popover label="Filters" open onOpenChange={() => toasterCase.closed.push('popover')}>
        Body
      </Popover>
      <Toaster store={toasterCase.store} />
    </>
  ),
};
