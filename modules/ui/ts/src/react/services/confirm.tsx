/** @jsxImportSource react */
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from './button.tsx';
import { useKitClass, useKitText } from './context.tsx';
import { Dialog, DialogFooter, type DialogSize } from './dialog.tsx';
import { LATE_FOCUS } from '../../services/focus.mts';
import { Input } from './text-input.tsx';
import '../../services/kit-css/confirm.css';

/** One row of what an action touches. */
export interface ConfirmRow {
  name: ReactNode;
  /** What stands beside the name in grey, such as the client of an invoice. */
  item?: ReactNode;
}

export interface ConfirmDialogProps {
  open: boolean;
  /** Called on Cancel, on Escape and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** The rows the action touches, in a box that scrolls after 180 px. An empty list draws none. */
  list?: readonly ConfirmRow[] | undefined;
  /** The width. Default `md`. */
  size?: DialogSize | undefined;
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

// The most rows that the 180 px box shows whole. A longer list scrolls, so the keyboard must reach it.
const ROWS_IN_VIEW = 4;

function ConfirmList({ rows }: { rows: readonly ConfirmRow[] }): ReactNode {
  const k = useKitClass('confirm');
  const title = (value: ReactNode): string | undefined => (typeof value === 'string' ? value : undefined);
  return (
    <ul role="list" className={k('list')} {...(rows.length > ROWS_IN_VIEW ? { tabIndex: 0, ...LATE_FOCUS } : {})}>
      {rows.map((row, at) => (
        <li key={at} className={k('row')}>
          <span className={k('name')} title={title(row.name)}>
            {row.name}
          </span>
          {row.item === undefined ? null : (
            <span className={k('item')} title={title(row.item)}>
              {row.item}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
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
    <Dialog role="alertdialog" open={props.open} onClose={props.onClose} title={props.title} description={props.description} size={props.size ?? 'md'}>
      <div className={k('root')}>
        {props.children}
        {props.list && props.list.length > 0 ? <ConfirmList rows={props.list} /> : null}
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
        <DialogFooter className={k('actions')}>
          <Button variant="ghost" onClick={props.onClose}>
            {props.cancelLabel ?? text.cancel}
          </Button>
          <Button variant={props.danger ? 'danger' : 'primary'} disabled={typed !== phrase} loading={busy} onClick={() => void confirm()}>
            {props.confirmLabel}
          </Button>
        </DialogFooter>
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
  /** The width. Default `md`. */
  size?: DialogSize | undefined;
  /** The label of the one button. Default `ok` of the kit text: `OK`. */
  okLabel?: string;
}

/** A dialog that tells one fact and has one button: `role="alertdialog"`. */
export function AlertDialog(props: AlertDialogProps): ReactNode {
  const k = useKitClass('confirm');
  const text = useKitText();
  return (
    <Dialog role="alertdialog" open={props.open} onClose={props.onClose} title={props.title} description={props.description} size={props.size ?? 'md'}>
      <div className={k('root')}>
        {props.children}
        <DialogFooter className={k('actions')}>
          <Button variant="primary" onClick={props.onClose}>
            {props.okLabel ?? text.ok}
          </Button>
        </DialogFooter>
      </div>
    </Dialog>
  );
}
