/** @jsxImportSource solid-js */
import { createSignal, type JSX } from 'solid-js';
import { useKitClass } from './context.tsx';
import { Button } from './controls.tsx';
import { Dialog } from './overlays.tsx';

export interface ConfirmDialogProps {
  open: boolean;
  /** Called on Cancel, on Escape and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: JSX.Element;
  description?: JSX.Element;
  children?: JSX.Element;
  confirmLabel: string;
  cancelLabel?: string;
  /** A destructive action: the confirm button is red. */
  danger?: boolean;
  /** Called on Confirm. The dialog shows busy until the promise settles. The parent closes it. */
  onConfirm: () => void | Promise<void>;
}

/** A dialog that asks to confirm one action: `role="alertdialog"`, Cancel first, so the focus starts on it. */
export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const k = useKitClass('confirm');
  const [busy, setBusy] = createSignal(false);
  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      await props.onConfirm();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog role="alertdialog" open={props.open} onClose={props.onClose} title={props.title} description={props.description}>
      <div class={k('root')}>
        {props.children}
        <div class={k('actions')}>
          <Button variant="ghost" onClick={() => props.onClose()}>
            {props.cancelLabel ?? 'Cancel'}
          </Button>
          <Button variant={props.danger ? 'danger' : 'primary'} loading={busy()} onClick={() => void confirm()}>
            {props.confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export interface AlertDialogProps {
  open: boolean;
  /** Called on OK, on Escape and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: JSX.Element;
  description?: JSX.Element;
  children?: JSX.Element;
  /** The label of the one button. Default `OK`. */
  okLabel?: string;
}

/** A dialog that tells one fact and has one button: `role="alertdialog"`. */
export function AlertDialog(props: AlertDialogProps): JSX.Element {
  const k = useKitClass('confirm');
  return (
    <Dialog role="alertdialog" open={props.open} onClose={props.onClose} title={props.title} description={props.description}>
      <div class={k('root')}>
        {props.children}
        <div class={k('actions')}>
          <Button variant="primary" onClick={() => props.onClose()}>
            {props.okLabel ?? 'OK'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
