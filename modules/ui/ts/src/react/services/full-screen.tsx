/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import type { DialogPartProps, DialogProps } from './dialog.tsx';
import { Modal } from './modal.tsx';
import '../../services/kit-css/full-screen.css';

export interface FullScreenProps extends Omit<DialogProps, 'size' | 'role'> {
  /** Hides the title from the eye. It still names the layer, such as over a picture that holds the words. */
  titleHidden?: boolean | undefined;
  /** What fills the screen behind the content, such as a picture. */
  ground?: ReactNode;
  /** Goes one step back in the layer. It draws a back button, and the back button of the host calls it. Without it that button closes the layer. */
  onBack?: (() => void) | undefined;
  /** Closes the layer with a drag down, and with a swipe from the leading screen edge. */
  drag?: boolean | undefined;
}

/**
 * A modal layer over the whole screen, with the keyboard rules, the scroll lock and the close
 * guards of `Dialog`. Its content stands in a column of 640 px at most, inside the safe areas.
 */
export function FullScreen({ open, titleHidden, closeButton, drag, ...rest }: FullScreenProps): ReactNode {
  if (!open) return null;
  return (
    <Modal
      {...rest}
      component="full-screen"
      modifiers={[titleHidden ? 'bare' : undefined, drag ? 'drag' : undefined]}
      closingWay={drag ? () => 'down' : undefined}
      closeButton={closeButton ?? true}
    />
  );
}

/** The content of a full screen layer, in the middle of its height while it is short. */
export function FullScreenBody({ children, className }: DialogPartProps): ReactNode {
  return <div className={cx(useKitClass('full-screen')('content'), className)}>{children}</div>;
}

/** The actions of a full screen layer. They stay at the bottom edge while the body scrolls. */
export function FullScreenFooter({ children, className }: DialogPartProps): ReactNode {
  return <div className={cx(useKitClass('full-screen')('footer'), className)}>{children}</div>;
}
