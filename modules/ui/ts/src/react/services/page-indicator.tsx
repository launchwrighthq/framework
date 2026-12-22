/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass, useKitText } from './context.tsx';
import '../../services/kit-css/page-indicator.css';

export interface PageIndicatorProps {
  count: number;
  /** The current page, from 0. */
  index: number;
  /** Makes each mark a button. Without it the marks are a picture that a screen reader skips. */
  onSelect?: ((index: number) => void) | undefined;
  /** The name of the group of buttons. */
  label?: string | undefined;
  /** The name of one button. Default "2 of 5". */
  pageLabel?: ((index: number) => string) | undefined;
  /** Default `dots`. */
  look?: 'dots' | 'bars' | undefined;
  /** `art` over a picture, `ground` on the page. Default `ground`. */
  tone?: 'art' | 'ground' | undefined;
  /** Fills the mark of the current page over `ms`, and keeps the marks before it filled. */
  timer?: { ms: number; paused: boolean } | undefined;
  className?: string | undefined;
}

/** The place in a row of pages: one dot or one bar for each page. */
export function PageIndicator({ count, index, onSelect, label, pageLabel, look, tone, timer, className }: PageIndicatorProps): ReactNode {
  const k = useKitClass('page-indicator');
  const text = useKitText();
  const item = k('item', look === 'bars' ? 'bar' : 'dot');
  const mark = (i: number): ReactNode => (
    <span className={k('mark', (timer ? i < index : i === index) && 'on')}>
      {timer && i === index ? <span className={k('fill')} style={{ animationDuration: `${timer.ms}ms`, animationPlayState: timer.paused ? 'paused' : 'running' }} /> : null}
    </span>
  );
  return (
    <div className={cx(k('root', look ?? 'dots', tone ?? 'ground'), className)} role={onSelect ? 'group' : undefined} aria-label={onSelect ? label : undefined} aria-hidden={onSelect ? undefined : 'true'}>
      {Array.from({ length: count }, (_, i) =>
        onSelect ? (
          <button key={i} type="button" className={item} aria-label={pageLabel?.(i) ?? text.placeOf(i + 1, count)} aria-current={i === index ? 'true' : undefined} onClick={() => onSelect(i)}>
            {mark(i)}
          </button>
        ) : (
          <span key={i} className={item}>
            {mark(i)}
          </span>
        ),
      )}
    </div>
  );
}
