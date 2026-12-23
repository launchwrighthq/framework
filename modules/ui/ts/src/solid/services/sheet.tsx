/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { closingWay } from '../../services/modal-drag.mts';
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
  /** Closes the sheet with a drag to its edge, and with a swipe from the leading screen edge. A top or bottom sheet shows a handle. */
  drag?: boolean | undefined;
  /** Goes one step back in a sheet with several steps. It draws a back button, and the back button of the host calls it. Without it that button closes the sheet. */
  onBack?: (() => void) | undefined;
  /** What fills the sheet behind its content, such as a picture. */
  ground?: JSX.Element;
  /** Puts the sheet in the middle of the screen from 640 px on, with the width of `size`. Under it the sheet comes from the bottom. */
  centred?: boolean | undefined;
}

/**
 * A modal panel on one edge of the screen, with a scrim. It has the keyboard rules of `Dialog`,
 * a close button, the overlay stack record, the scroll lock and the close guards. The back button
 * of the host closes it. A drag asks the close guards too, and the sheet goes home when one refuses.
 */
export function Sheet(props: SheetProps): JSX.Element {
  const side = (): SheetSide => (props.centred ? 'bottom' : (props.side ?? 'right'));
  const wide = (): boolean => !props.centred && (side() === 'top' || side() === 'bottom');
  return (
    <Show when={props.open}>
      <Modal
        component="sheet"
        side={side()}
        modifiers={[side(), wide() ? undefined : (props.size ?? 'md'), props.centred ? 'centred' : undefined, props.drag ? 'drag' : undefined]}
        closingWay={props.drag ? () => closingWay(side(), props.centred) : undefined}
        onBack={props.onBack}
        ground={props.ground}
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
