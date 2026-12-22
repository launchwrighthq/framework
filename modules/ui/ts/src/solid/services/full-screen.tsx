/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import type { DialogPartProps, DialogProps } from './dialog.tsx';
import { Modal } from './modal.tsx';
import '../../services/kit-css/full-screen.css';

export interface FullScreenProps extends Omit<DialogProps, 'size' | 'role'> {
  /** Hides the title from the eye. It still names the layer, such as over a picture that holds the words. */
  titleHidden?: boolean | undefined;
  /** What fills the screen behind the content, such as a picture. */
  ground?: JSX.Element;
  /** Goes one step back in the layer. It draws a back button, and the back button of the host calls it. Without it that button closes the layer. */
  onBack?: (() => void) | undefined;
  /** Closes the layer with a drag down, and with a swipe from the leading screen edge. */
  drag?: boolean | undefined;
}

/**
 * A modal layer over the whole screen, with the keyboard rules, the scroll lock and the close
 * guards of `Dialog`. Its content stands in a column of 640 px at most, inside the safe areas.
 */
export function FullScreen(props: FullScreenProps): JSX.Element {
  return (
    <Show when={props.open}>
      <Modal
        component="full-screen"
        modifiers={[props.titleHidden ? 'bare' : undefined, props.drag ? 'drag' : undefined]}
        closingWay={props.drag ? () => 'down' : undefined}
        onClose={() => props.onClose()}
        onBack={props.onBack}
        ground={props.ground}
        title={props.title}
        description={props.description}
        closeButton={props.closeButton ?? true}
        closeLabel={props.closeLabel}
        class={props.class}
      >
        {props.children}
      </Modal>
    </Show>
  );
}

/** The content of a full screen layer, in the middle of its height while it is short. */
export function FullScreenBody(props: DialogPartProps): JSX.Element {
  const k = useKitClass('full-screen');
  return <div class={cx(k('content'), props.class)}>{props.children}</div>;
}

/** The actions of a full screen layer. They stay at the bottom edge while the body scrolls. */
export function FullScreenFooter(props: DialogPartProps): JSX.Element {
  const k = useKitClass('full-screen');
  return <div class={cx(k('footer'), props.class)}>{props.children}</div>;
}
