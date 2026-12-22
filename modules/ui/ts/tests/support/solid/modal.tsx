/** @jsxImportSource solid-js */
// The Dialog, Sheet and useConfirm cases. The other kit has the same names.
import { createSignal, type JSX } from 'solid-js';
import { Button, ConfirmDialog, ConfirmProvider, Dialog, DialogBody, DialogFooter, DialogHeader, Input, KitProvider, Sheet, SheetBody, SheetFooter, useConfirm } from '../../../src/solid/index.mts';
import { CASE_ROWS } from '../confirm-rows.mts';
import { log } from '../cases.mts';

const idle = (): void => undefined;

function ProjectDialog(): JSX.Element {
  const [open, setOpen] = createSignal(false);
  return (
    <div>
      <button id="opener" onClick={() => setOpen(true)}>
        Open
      </button>
      <Dialog open={open()} title="New project" onClose={() => setOpen(false)}>
        <DialogBody>
          <a href="#help">Help</a>
          <p id="note">A note</p>
          <Input label="Name" value="Website" />
        </DialogBody>
        <DialogFooter>
          <Button>Create</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

function Asker(): JSX.Element {
  const confirm = useConfirm();
  const ask = async (): Promise<void> => {
    const yes = await confirm({ title: 'Delete 5 invoices?', body: 'You cannot undo this.', list: CASE_ROWS, danger: true });
    log.push(`answer ${yes}`);
  };
  return (
    <button id="ask" onClick={() => void ask()}>
      Ask
    </button>
  );
}

export const cases: Record<string, () => JSX.Element> = {
  small: () => <Dialog open size="sm" title="Small" onClose={idle} />,
  plain: () => <Dialog open title="Plain" onClose={idle} />,
  parts: () => (
    <Dialog open title="Pick" onClose={idle}>
      <DialogHeader>Search</DialogHeader>
      <DialogBody>Rows</DialogBody>
      <DialogFooter>Actions</DialogFooter>
    </Dialog>
  ),
  localized: () => (
    <KitProvider text={{ close: 'Schliessen' }}>
      <Dialog open title="Plain" onClose={idle} />
    </KitProvider>
  ),
  top: () => (
    <Sheet open side="top" size="lg" title="Notice" onClose={idle}>
      <SheetBody>Text</SheetBody>
      <SheetFooter>Actions</SheetFooter>
    </Sheet>
  ),
  wide: () => <Sheet open side="left" size="3xl" title="Detail" onClose={idle} />,
  list: () => <ConfirmDialog open title="Delete" confirmLabel="Delete" list={CASE_ROWS} onConfirm={idle} onClose={idle} />,
  shortList: () => <ConfirmDialog open title="Delete" confirmLabel="Delete" list={CASE_ROWS.slice(0, 3)} onConfirm={idle} onClose={idle} />,
  project: () => <ProjectDialog />,
  ask: () => (
    <ConfirmProvider okLabel="Yes">
      <Asker />
    </ConfirmProvider>
  ),
};
