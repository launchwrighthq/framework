/** @jsxImportSource react */
import type { ReactNode } from 'react';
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
  ground?: ReactNode;
  /** Puts the sheet in the middle of the screen from 640 px on, with the width of `size`. Under it the sheet comes from the bottom. */
  centred?: boolean | undefined;
}

/**
 * A modal panel on one edge of the screen, with a scrim. It has the keyboard rules of `Dialog`,
 * a close button, the overlay stack record, the scroll lock and the close guards. The back button
 * of the host closes it. A drag asks the close guards too, and the sheet goes home when one refuses.
 */
export function Sheet({ open, side: edge = 'right', size = 'md', closeButton, drag, centred, ...rest }: SheetProps): ReactNode {
  if (!open) return null;
  const side = centred ? 'bottom' : edge;
  const wide = !centred && (side === 'top' || side === 'bottom');
  return (
    <Modal
      {...rest}
      component="sheet"
      side={side}
      modifiers={[side, wide ? undefined : size, centred ? 'centred' : undefined, drag ? 'drag' : undefined]}
      closingWay={drag ? () => closingWay(side, centred) : undefined}
      closeButton={closeButton ?? true}
    />
  );
}

/** The props of `SheetHeader`, `SheetBody` and `SheetFooter`. */
export interface SheetPartProps {
  children?: ReactNode;
  className?: string | undefined;
}

/** A row that stays under the title while the body scrolls, such as a search field or a tab list. */
export function SheetHeader({ children, className }: SheetPartProps): ReactNode {
  return <div className={cx(useKitClass('sheet')('subheader'), className)}>{children}</div>;
}

/** The content of a sheet between its head and its footer, with even space between the fields. */
export function SheetBody({ children, className }: SheetPartProps): ReactNode {
  return <div className={cx(useKitClass('sheet')('content'), className)}>{children}</div>;
}

/** The actions of a sheet. They stand at the bottom edge while the body scrolls, also inside a form. */
export function SheetFooter({ children, className }: SheetPartProps): ReactNode {
  return <div className={cx(useKitClass('sheet')('footer'), className)}>{children}</div>;
}
