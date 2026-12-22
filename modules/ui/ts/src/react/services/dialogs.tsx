/** @jsxImportSource react */
import { type ReactNode, useEffect, useState } from 'react';
import { useKitClass, useKitText } from './context.tsx';
import { Button, Input } from './controls.tsx';
import { Dialog } from './overlays.tsx';
import '../../services/kit-css/dialogs.css';

export interface ConfirmDialogProps {
  open: boolean;
  /** Called on Cancel, on Escape and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  /** The label of the cancel button. Default `cancel` of the kit text: `Cancel`. */
  cancelLabel?: string | undefined;
  /** A destructive action: the confirm button is red. */
  danger?: boolean | undefined;
  /** The confirm button stays off until the operator types this exact text. An empty phrase asks for none. */
  phrase?: string | undefined;
  /** The label of the phrase field. Default `typeToConfirm` of the kit text: `Type <phrase> to confirm`. */
  phraseLabel?: string | undefined;
  /** Called on Confirm. The dialog shows busy until the promise settles. The parent closes it. */
  onConfirm: () => void | Promise<void>;
}

/**
 * A dialog that asks to confirm one action: `role="alertdialog"`, Cancel first, so the focus starts on it.
 * With `phrase`, the phrase field comes first and takes the focus.
 */
export function ConfirmDialog(props: ConfirmDialogProps): ReactNode {
  const k = useKitClass('confirm');
  const text = useKitText();
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const phrase = props.phrase ?? '';

  useEffect(() => {
    if (props.open) setTyped('');
  }, [props.open]);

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
      <div className={k('root')}>
        {props.children}
        {phrase === '' ? null : (
          <Input
            label={props.phraseLabel ?? text.typeToConfirm(phrase)}
            value={typed}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(event) => setTyped(event.target.value)}
          />
        )}
        <div className={k('actions')}>
          <Button variant="ghost" onClick={props.onClose}>
            {props.cancelLabel ?? text.cancel}
          </Button>
          <Button variant={props.danger ? 'danger' : 'primary'} disabled={typed !== phrase} loading={busy} onClick={() => void confirm()}>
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
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** The label of the one button. Default `ok` of the kit text: `OK`. */
  okLabel?: string;
}

/** A dialog that tells one fact and has one button: `role="alertdialog"`. */
export function AlertDialog(props: AlertDialogProps): ReactNode {
  const k = useKitClass('confirm');
  const text = useKitText();
  return (
    <Dialog role="alertdialog" open={props.open} onClose={props.onClose} title={props.title} description={props.description}>
      <div className={k('root')}>
        {props.children}
        <div className={k('actions')}>
          <Button variant="primary" onClick={props.onClose}>
            {props.okLabel ?? text.ok}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
