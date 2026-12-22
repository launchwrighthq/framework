/** @jsxImportSource solid-js */
// The Toaster cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Dialog, Popover, Toaster } from '../../../src/solid/index.mts';
import { toasterCase } from '../toaster.mts';

export const cases: Record<string, () => JSX.Element> = {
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
