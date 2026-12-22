/** @jsxImportSource solid-js */
import { createEffect, createSignal, createUniqueId, on, type JSX } from 'solid-js';
import { Button } from './button.tsx';
import { useKitClass, useKitText } from './context.tsx';
import { Dialog, DialogFooter, type DialogSize } from './dialog.tsx';
import { Textarea } from './text-input.tsx';
import '../../services/kit-css/reason.css';

export interface ReasonDialogProps {
  open: boolean;
  onClose: () => void;
  title: JSX.Element;
  description?: JSX.Element;
  /** The width. Default `md`. */
  size?: DialogSize | undefined;
  /** The label of the reason field. */
  reasonLabel: string;
  confirmLabel: string;
  /** The label of the cancel button. Default `cancel` of the kit text: `Cancel`. */
  cancelLabel?: string;
  /** A destructive action: the confirm button is red. */
  danger?: boolean;
  /** Fewest characters after trim. Default 1. */
  minLength?: number;
  maxLength?: number;
  /** Gets the trimmed reason. The dialog shows busy until the promise settles. It handles its own errors. */
  onConfirm: (reason: string) => void | Promise<void>;
}

/** A dialog that asks for the reason of an audited write. The confirm button waits for a reason. */
export function ReasonDialog(props: ReasonDialogProps): JSX.Element {
  const k = useKitClass('reason');
  const text = useKitText();
  const fieldId = createUniqueId();
  const [reason, setReason] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const ready = () => reason().trim().length >= (props.minLength ?? 1) && !busy();

  createEffect(
    on(
      () => props.open,
      (open) => {
        if (open) setReason('');
      },
    ),
  );

  const submit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    if (!ready()) return;
    setBusy(true);
    try {
      await props.onConfirm(reason().trim());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} onClose={props.onClose} title={props.title} description={props.description} size={props.size ?? 'md'} closeButton={false}>
      <form class={k('root')} onSubmit={(event) => void submit(event)}>
        <Textarea id={fieldId} label={props.reasonLabel} value={reason()} required maxLength={props.maxLength} onInput={(event) => setReason(event.currentTarget.value)} />
        <DialogFooter class={k('actions')}>
          <Button variant="ghost" onClick={() => props.onClose()}>
            {props.cancelLabel ?? text.cancel}
          </Button>
          <Button type="submit" variant={props.danger ? 'danger' : 'primary'} disabled={!ready()} loading={busy()}>
            {props.confirmLabel}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
