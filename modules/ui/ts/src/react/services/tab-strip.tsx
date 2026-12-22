/** @jsxImportSource react */
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { TabsMachine } from '../../services/machines/tabs.mts';
import { overflowSide, revealSelected, scrollTabs, type TabOverflow, watchOverflow } from '../../services/tab-scroll.mts';
import { cx, useKitClass } from './context.tsx';
import { Count } from './count.tsx';
import '../../services/kit-css/tabs.css';

export interface TabStripProps {
  machine: TabsMachine;
  items: ReadonlyArray<{ id: string; label: ReactNode; disabled?: boolean; count?: number | null | undefined }>;
  selected: string;
  /** The name of the tab list for assistive technology. */
  label: string;
  /** The id prefix that ties each tab to its panel: `<base>-tab-<id>` and `<base>-panel-<id>`. */
  base: string;
  variant?: 'line' | 'pills' | 'vertical' | undefined;
  /** The panels, when they stand in the root of the tabs. */
  children?: ReactNode;
  className?: string | undefined;
}

/** The tab list of `Tabs` and `CodePanel`, with its edge fades and scroll buttons. */
export function TabStrip({ machine, items, selected, label, base, variant, children, className }: TabStripProps): ReactNode {
  const k = useKitClass('tabs');
  const list = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState<TabOverflow | null>(null);
  const count = items.length;

  useEffect(() => {
    const el = list.current;
    return el ? watchOverflow(el, setOverflow, () => revealSelected(el)) : undefined;
  }, []);
  useEffect(() => {
    if (!list.current) return;
    revealSelected(list.current);
    setOverflow(overflowSide(list.current));
  }, [selected, count]);

  const onKeyDown = (event: { key: string; preventDefault(): void }) => {
    const next = machine.key(event.key);
    if (next === null) return;
    event.preventDefault();
    (list.current?.children[next] as HTMLElement | undefined)?.focus();
  };

  return (
    <div className={cx(k('root', variant !== 'line' && variant), className)} data-overflow={overflow ?? undefined}>
      <div ref={list} role="tablist" aria-label={label} aria-orientation={variant === 'vertical' ? 'vertical' : undefined} className={k('list')} onKeyDown={onKeyDown}>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`${base}-tab-${item.id}`}
            aria-selected={selected === item.id ? 'true' : 'false'}
            aria-controls={`${base}-panel-${item.id}`}
            tabIndex={selected === item.id ? 0 : -1}
            disabled={item.disabled}
            className={k('tab')}
            onClick={() => machine.select(item.id)}
          >
            {item.label}
            {typeof item.count === 'number' ? ' ' : null}
            <Count value={item.count} />
          </button>
        ))}
      </div>
      {(['start', 'end'] as const).map((side) => (
        <button key={side} type="button" className={k('scroll')} data-side={side} aria-hidden="true" tabIndex={-1} onClick={() => list.current && scrollTabs(list.current, side)}>
          {side === 'start' ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
        </button>
      ))}
      {children}
    </div>
  );
}
