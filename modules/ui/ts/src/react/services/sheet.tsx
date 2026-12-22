/** @jsxImportSource react */
import type { ReactNode } from 'react';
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
export function Sheet({ open, side = 'right', size = 'md', closeButton, ...rest }: SheetProps): ReactNode {
  if (!open) return null;
  const wide = side === 'top' || side === 'bottom';
  return <Modal {...rest} component="sheet" side={side} modifiers={[side, wide ? undefined : size]} closeButton={closeButton ?? true} />;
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
