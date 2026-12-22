/** @jsxImportSource react */
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { pageScroller, watchPassed } from '../../services/page-scroll.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/top-bar.css';

export interface TopBarProps {
  /** The title of the screen. Pass a heading element, such as `h1`, when the page has no other one. */
  title?: ReactNode;
  /** The start of the row, such as a back button or the brand. */
  start?: ReactNode;
  /** The end of the row, such as icon buttons. */
  end?: ReactNode;
  /** A second row under the title, such as a search field or tabs. */
  children?: ReactNode;
  /** Default `start`. */
  align?: 'start' | 'center' | undefined;
  /** `clear` shows the page through the bar until the page scrolls. Default `solid`. */
  ground?: 'solid' | 'clear' | undefined;
  /** `sticky` stays at the top while the page scrolls. Default `sticky`. */
  placement?: 'sticky' | 'static' | undefined;
  className?: string | undefined;
}

/** The bar at the top of a screen, clear of the safe area. `data-scrolled` says that the page moved under it. */
export function TopBar({ title, start, end, children, align, ground, placement, className }: TopBarProps): ReactNode {
  const k = useKitClass('top-bar');
  const root = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const sticks = placement !== 'static';
  useEffect(() => {
    if (sticks && root.current) return watchPassed(pageScroller(root.current), 0, setScrolled);
    setScrolled(false);
    return undefined;
  }, [sticks]);
  return (
    <header ref={root} className={cx(k('root', placement ?? 'sticky', align === 'center' && 'center', ground === 'clear' && 'clear'), className)} data-scrolled={scrolled ? '' : undefined}>
      <div className={k('row')}>
        {start == null ? null : <div className={k('start')}>{start}</div>}
        {title == null ? null : <div className={k('title')}>{title}</div>}
        {end == null ? null : <div className={k('end')}>{end}</div>}
      </div>
      {children == null ? null : <div className={k('below')}>{children}</div>}
    </header>
  );
}
