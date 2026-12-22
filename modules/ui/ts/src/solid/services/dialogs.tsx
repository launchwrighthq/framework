/** @jsxImportSource solid-js */
import { createEffect, createSignal, type JSX, on, Show } from 'solid-js';
import { useKitClass, useKitText } from './context.tsx';
import { Button, Input } from './controls.tsx';
import { Dialog } from './overlays.tsx';
import '../../services/kit-css/dialogs.css';

export interface ConfirmDialogProps {
  open: boolean;
  /** Called on Cancel, on Escape and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: JSX.Element;
  description?: JSX.Element;
  children?: JSX.Element;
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
export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const k = useKitClass('confirm');
  const text = useKitText();
  const [busy, setBusy] = createSignal(false);
  const [typed, setTyped] = createSignal('');
  const phrase = (): string => props.phrase ?? '';

  createEffect(
    on(
      () => props.open,
      (open) => {
        if (open) setTyped('');
      },
    ),
  );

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
        <Show when={phrase() !== ''}>
          <Input
            label={props.phraseLabel ?? text.typeToConfirm(phrase())}
            value={typed()}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            onInput={(event) => setTyped(event.currentTarget.value)}
          />
        </Show>
        <div class={k('actions')}>
          <Button variant="ghost" onClick={() => props.onClose()}>
            {props.cancelLabel ?? text.cancel}
          </Button>
          <Button variant={props.danger ? 'danger' : 'primary'} disabled={typed() !== phrase()} loading={busy()} onClick={() => void confirm()}>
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
  /** The label of the one button. Default `ok` of the kit text: `OK`. */
  okLabel?: string;
}

/** A dialog that tells one fact and has one button: `role="alertdialog"`. */
export function AlertDialog(props: AlertDialogProps): JSX.Element {
  const k = useKitClass('confirm');
  const text = useKitText();
  return (
    <Dialog role="alertdialog" open={props.open} onClose={props.onClose} title={props.title} description={props.description}>
      <div class={k('root')}>
        {props.children}
        <div class={k('actions')}>
          <Button variant="primary" onClick={() => props.onClose()}>
            {props.okLabel ?? text.ok}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
