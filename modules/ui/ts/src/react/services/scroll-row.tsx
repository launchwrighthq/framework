/** @jsxImportSource react */
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { bindRow, pageRow } from '../../services/scroll-row.mts';
import type { TabOverflow } from '../../services/tab-scroll.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import '../../services/kit-css/scroll-row.css';

export interface ScrollRowProps {
  /** The name of the row for assistive technology. */
  label: string;
  /** The items. Each one is a direct child and keeps its own width. */
  children?: ReactNode;
  /** The title over the row. Pass a heading element when the page needs one. */
  title?: ReactNode;
  /** A link or a button before the pager, such as "View all". */
  action?: ReactNode;
  /** The point where an item comes to rest. `center` always rests on an item. Default `start`. */
  snap?: 'start' | 'center' | 'none' | undefined;
  /** The space between two items, in pixels. Default 12. */
  gap?: number | undefined;
  /** The two page buttons, for a pointer that hovers. Default `auto`. */
  pager?: 'auto' | 'none' | undefined;
  className?: string | undefined;
}

/** One row of items that scrolls sideways: by finger, by mouse drag, by key and by page button. */
export function ScrollRow({ label, children, title, action, snap, gap, pager, className }: ScrollRowProps): ReactNode {
  const k = useKitClass('scroll-row');
  const text = useKitText();
  const track = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState<TabOverflow | null>(null);
  useEffect(() => (track.current ? bindRow(track.current, setOverflow) : undefined), []);
  const page = (side: 'start' | 'end'): ReactNode => (
    <button type="button" className={k('page')} aria-label={side === 'start' ? text.previous : text.next} disabled={overflow !== side && overflow !== 'both'} onClick={() => track.current && pageRow(track.current, side)}>
      {side === 'start' ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
    </button>
  );
  return (
    <div className={cx(k('root', snap !== 'none' && (snap ?? 'start')), className)} data-overflow={overflow ?? undefined}>
      {title == null && action == null && pager === 'none' ? null : (
        <div className={k('head')}>
          {title == null ? null : <div className={k('title')}>{title}</div>}
          {action}
          {pager === 'none' ? null : (
            <div className={k('pager')}>
              {page('start')}
              {page('end')}
            </div>
          )}
        </div>
      )}
      <div ref={track} role="group" aria-label={label} tabIndex={0} className={k('track')} style={gap === undefined ? undefined : { gap }}>
        {children}
      </div>
    </div>
  );
}
