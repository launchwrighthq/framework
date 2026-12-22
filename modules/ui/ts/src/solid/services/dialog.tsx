/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import { Modal } from './modal.tsx';
import '../../services/kit-css/dialog.css';

/** The fixed width of a dialog: 384, 448, 512, 576 or 672 px. A narrow screen takes it down to its own width. */
export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl';

export interface DialogProps {
  open: boolean;
  /** Called on Escape, on the close button and on a click on the backdrop. The parent sets `open` to false. */
  onClose: () => void;
  title: JSX.Element;
  description?: JSX.Element;
  class?: string;
  children?: JSX.Element;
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
export function Dialog(props: DialogProps): JSX.Element {
  return (
    <Show when={props.open}>
      <Modal
        component="dialog"
        modifiers={[props.size ?? 'lg']}
        onClose={() => props.onClose()}
        title={props.title}
        description={props.description}
        role={props.role}
        closeButton={props.closeButton ?? props.role !== 'alertdialog'}
        closeLabel={props.closeLabel}
        closeLast
        class={props.class}
      >
        {props.children}
      </Modal>
    </Show>
  );
}

/** The props of `DialogHeader`, `DialogBody` and `DialogFooter`. */
export interface DialogPartProps {
  children?: JSX.Element;
  class?: string | undefined;
}

/** A row that stays under the title while the body scrolls, such as a search field or a tab list. */
export function DialogHeader(props: DialogPartProps): JSX.Element {
  const k = useKitClass('dialog');
  return <div class={cx(k('subheader'), props.class)}>{props.children}</div>;
}

/** The content of a dialog between its head and its footer, with even space between the fields. */
export function DialogBody(props: DialogPartProps): JSX.Element {
  const k = useKitClass('dialog');
  return <div class={cx(k('content'), props.class)}>{props.children}</div>;
}

/** The actions of a dialog. They stay at the bottom edge while the body scrolls, also inside a form. */
export function DialogFooter(props: DialogPartProps): JSX.Element {
  const k = useKitClass('dialog');
  return <div class={cx(k('footer'), props.class)}>{props.children}</div>;
}
