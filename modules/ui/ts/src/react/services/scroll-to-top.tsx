/** @jsxImportSource react */
import ArrowUp from 'lucide-react/icons/arrow-up';
import { type ReactNode, useEffect, useRef, useState } from 'react';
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
  className?: string | undefined;
}

/** A round button that scrolls the page back to its start. It reads the scroller that holds it. */
export function ScrollToTop({ after = 400, visible, label, placement, className }: ScrollToTopProps): ReactNode {
  const k = useKitClass('scroll-to-top');
  const text = useKitText();
  const button = useRef<HTMLButtonElement>(null);
  const [passed, setPassed] = useState(false);
  useEffect(() => (button.current ? watchPassed(pageScroller(button.current), after, setPassed) : undefined), [after]);
  return (
    <button ref={button} type="button" className={cx(k('root', placement ?? 'fixed'), className)} data-shown={(visible ?? passed) ? '' : undefined} aria-label={label ?? text.scrollToTop} onClick={(event) => scrollToStart(pageScroller(event.currentTarget))}>
      <ArrowUp aria-hidden="true" />
    </button>
  );
}
