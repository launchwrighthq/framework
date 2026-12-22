/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import type { DialogProps } from './dialog.tsx';
import { Modal } from './modal.tsx';
import '../../services/kit-css/sheet.css';

export type SheetSide = 'top' | 'bottom' | 'right' | 'left';

/** The width of a left or right sheet: 384, 448, 512, 576, 672 or 768 px. */
export type SheetSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl';

export interface SheetProps extends Omit<DialogProps, 'size'> {
  /** The edge the sheet comes from. Default `right`. */
  side?: SheetSide;
  /** The width of a left or right sheet. Default `md`. A top or bottom sheet takes the full width. */
  size?: SheetSize | undefined;
  /** Closes every other open overlay before the sheet opens. */
  exclusive?: boolean;
}

/**
 * A modal panel on one edge of the screen, with a scrim. It has the keyboard rules of `Dialog`,
 * a close button, the overlay stack record, the scroll lock and the close guards.
 */
export function Sheet(props: SheetProps): JSX.Element {
  const side = (): SheetSide => props.side ?? 'right';
  const wide = (): boolean => side() === 'top' || side() === 'bottom';
  return (
    <Show when={props.open}>
      <Modal
        component="sheet"
        side={side()}
        modifiers={[side(), wide() ? undefined : (props.size ?? 'md')]}
        onClose={() => props.onClose()}
        title={props.title}
        description={props.description}
        role={props.role}
        exclusive={props.exclusive}
        closeButton={props.closeButton ?? true}
        closeLabel={props.closeLabel}
        class={props.class}
      >
        {props.children}
      </Modal>
    </Show>
  );
}

/** The props of `SheetHeader`, `SheetBody` and `SheetFooter`. */
export interface SheetPartProps {
  children?: JSX.Element;
  class?: string | undefined;
}

/** A row that stays under the title while the body scrolls, such as a search field or a tab list. */
export function SheetHeader(props: SheetPartProps): JSX.Element {
  const k = useKitClass('sheet');
  return <div class={cx(k('subheader'), props.class)}>{props.children}</div>;
}

/** The content of a sheet between its head and its footer, with even space between the fields. */
export function SheetBody(props: SheetPartProps): JSX.Element {
  const k = useKitClass('sheet');
  return <div class={cx(k('content'), props.class)}>{props.children}</div>;
}

/** The actions of a sheet. They stand at the bottom edge while the body scrolls, also inside a form. */
export function SheetFooter(props: SheetPartProps): JSX.Element {
  const k = useKitClass('sheet');
  return <div class={cx(k('footer'), props.class)}>{props.children}</div>;
}
