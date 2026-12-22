/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import { Modal } from './modal.tsx';
import '../../services/kit-css/dialog.css';

/** The fixed width of a dialog: 384, 448, 512, 576 or 672 px. A narrow screen takes it down to its own width. */
export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl';

export interface DialogProps {
  open: boolean;
  /** Called on Escape, on the close button and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  className?: string;
  children?: ReactNode;
  /** `alertdialog` for a dialog that interrupts to ask for an answer. Default `dialog`. */
  role?: 'dialog' | 'alertdialog';
  /** The width. Default `lg`. */
  size?: DialogSize | undefined;
  /** Shows the close button in the corner. Default true, and false for an `alertdialog`. */
  closeButton?: boolean | undefined;
  /** The label of the close button. Default `close` of the kit text: `Close`. */
  closeLabel?: string | undefined;
}

/**
 * A modal dialog: `role="dialog"`, `aria-modal`, labelled by its title. On open the focus moves to
 * the first field inside, else to the first control. Tab stays inside, Escape closes, and on close
 * the focus goes back to the element that had it before. While open it is in the overlay stack and
 * the page does not scroll. Escape, the close button and the scrim ask the close guards of the
 * content first (`useCloseGuard`). The title stays in place while the body scrolls.
 */
export function Dialog({ open, role, size, closeButton, ...rest }: DialogProps): ReactNode {
  if (!open) return null;
  return <Modal {...rest} component="dialog" role={role} modifiers={[size ?? 'lg']} closeButton={closeButton ?? role !== 'alertdialog'} closeLast />;
}

/** The props of `DialogHeader`, `DialogBody` and `DialogFooter`. */
export interface DialogPartProps {
  children?: ReactNode;
  className?: string | undefined;
}

/** A row that stays under the title while the body scrolls, such as a search field or a tab list. */
export function DialogHeader({ children, className }: DialogPartProps): ReactNode {
  return <div className={cx(useKitClass('dialog')('subheader'), className)}>{children}</div>;
}

/** The content of a dialog between its head and its footer, with even space between the fields. */
export function DialogBody({ children, className }: DialogPartProps): ReactNode {
  return <div className={cx(useKitClass('dialog')('content'), className)}>{children}</div>;
}

/** The actions of a dialog. They stay at the bottom edge while the body scrolls, also inside a form. */
export function DialogFooter({ children, className }: DialogPartProps): ReactNode {
  return <div className={cx(useKitClass('dialog')('footer'), className)}>{children}</div>;
}
