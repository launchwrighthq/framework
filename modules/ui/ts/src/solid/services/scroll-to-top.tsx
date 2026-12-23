/** @jsxImportSource solid-js */
import ArrowUp from 'lucide-solid/icons/arrow-up';
import { createEffect, createSignal, type JSX, onCleanup } from 'solid-js';
import { pageScroller, scrollToStart, watchPassed } from '../../services/page-scroll.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import '../../services/kit-css/scroll-to-top.css';

export interface ScrollToTopProps {
  /** The scroll in pixels after which the button shows. Default 400. */
  after?: number | undefined;
  /** Shows or hides the button when the parent decides. */
  visible?: boolean | undefined;
  /** The accessible name. Default "Back to top". */
  label?: string | undefined;
  /** `fixed` stands at the bottom end corner of the screen. Default `fixed`. */
  placement?: 'fixed' | 'static' | undefined;
  class?: string | undefined;
}

/** A round button that scrolls the page back to its start. It reads the scroller that holds it. */
export function ScrollToTop(props: ScrollToTopProps): JSX.Element {
  const k = useKitClass('scroll-to-top');
  const text = useKitText();
  let button: HTMLButtonElement | undefined;
  const [passed, setPassed] = createSignal(false);
  createEffect(() => {
    const after = props.after ?? 400;
    if (button) onCleanup(watchPassed(pageScroller(button), after, setPassed));
  });
  return (
    <button ref={button} type="button" class={cx(k('root', props.placement ?? 'fixed'), props.class)} data-shown={(props.visible ?? passed()) ? '' : undefined} aria-label={props.label ?? text.scrollToTop} onClick={(event) => scrollToStart(pageScroller(event.currentTarget))}>
      <ArrowUp aria-hidden="true" />
    </button>
  );
}
