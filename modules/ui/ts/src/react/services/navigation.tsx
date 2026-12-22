/** @jsxImportSource react */
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { anchorPanel } from '../../services/anchor.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { MenuMachine } from '../../services/machines/menu.mts';
import { TabsMachine } from '../../services/machines/tabs.mts';
import { overflowSide, revealTab, scrollTabs, watchOverflow, type TabOverflow } from '../../services/tab-scroll.mts';
import { cx, useKitClass } from './context.tsx';
import { Count } from './display.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/navigation.css';

export interface TabItem {
  id: string;
  label: ReactNode;
  /** The panel content. Only the selected panel renders it. */
  content: () => ReactNode;
  disabled?: boolean;
  /** A count after the label. Null draws a placeholder until the first answer. */
  count?: number | null | undefined;
}

export interface TabsProps {
  items: TabItem[];
  /** The name of the tab list for assistive technology. */
  label: string;
  /** The selected tab when the parent owns it. */
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  className?: string;
}

/**
 * Tabs with automatic activation: the arrow keys, Home and End move the focus and select the tab.
 * Only the selected tab is in the Tab order (roving `tabindex`). A list wider than its box scrolls:
 * the root gets `data-overflow`, the hidden side fades and shows a scroll button.
 */
export function Tabs({ items, label, value, defaultValue, onChange, className }: TabsProps): ReactNode {
  const k = useKitClass('tabs');
  const base = useId();
  const m = useKitMachine({ items, value, defaultValue, onChange }, (p) => new TabsMachine(p));
  const selected = m.selected();
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const list = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState<TabOverflow | null>(null);

  const selectedIndex = items.findIndex((item) => item.id === selected);
  const count = items.length;

  useEffect(() => (list.current ? watchOverflow(list.current, setOverflow) : undefined), []);
  useEffect(() => {
    const el = list.current;
    const tab = tabs.current[selectedIndex];
    if (!el) return;
    if (tab) revealTab(el, tab);
    setOverflow(overflowSide(el));
  }, [selectedIndex, count]);

  const onKeyDown = (event: { key: string; preventDefault(): void }) => {
    const next = m.key(event.key);
    if (next === null) return;
    event.preventDefault();
    tabs.current[next]?.focus();
  };

  return (
    <div className={cx(k('root'), className)} data-overflow={overflow ?? undefined}>
      <div ref={list} role="tablist" aria-label={label} className={k('list')} onKeyDown={onKeyDown}>
        {items.map((item, index) => (
          <button
            key={item.id}
            ref={(el) => {
              tabs.current[index] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${item.id}`}
            aria-selected={selected === item.id ? 'true' : 'false'}
            aria-controls={`${base}-panel-${item.id}`}
            tabIndex={selected === item.id ? 0 : -1}
            disabled={item.disabled}
            className={k('tab')}
            onClick={() => m.select(item.id)}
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
      {items.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`${base}-panel-${item.id}`}
          aria-labelledby={`${base}-tab-${item.id}`}
          tabIndex={0}
          hidden={selected !== item.id}
          className={k('panel')}
        >
          {selected === item.id ? item.content() : null}
        </div>
      ))}
    </div>
  );
}

export interface MenuItem {
  id: string;
  label: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}

export interface MenuProps {
  /** The trigger button's content. */
  label: ReactNode;
  items: MenuItem[];
  className?: string;
}

/**
 * A menu button. Enter, Space and ArrowDown open the menu on the first item, ArrowUp on the last.
 * In the menu the arrow keys, Home and End move, Enter and Space choose, Escape closes and returns
 * the focus to the trigger, Tab closes. The open list shows in the top layer at the trigger.
 */
export function Menu({ label, items, className }: MenuProps): ReactNode {
  const k = useKitClass('menu');
  const base = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const m = useKitMachine(items, (p) => new MenuMachine(p, () => trigger.current?.focus()));
  const { open, active } = m.state();
  const list = useRef<HTMLUListElement>(null);

  // A layout effect, so the list is in the top layer before the focus effect below moves into it.
  useLayoutEffect(() => (open && trigger.current && list.current ? anchorPanel(trigger.current, list.current) : undefined), [open]);
  useEffect(() => {
    if (open) refs.current[active]?.focus();
  }, [open, active]);
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) m.close(false);
    };
    // The list handles Escape when an item has the focus. With every item disabled no item takes it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) m.close(true);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, m]);

  return (
    <div ref={root} className={cx(k('root'), className)}>
      <button
        ref={trigger}
        type="button"
        id={`${base}-trigger`}
        className={k('trigger')}
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={`${base}-menu`}
        onClick={() => m.toggle()}
        onKeyDown={(event) => applyKey(event, m.triggerKey(event.key))}
      >
        {label}
      </button>
      <ul ref={list} role="menu" id={`${base}-menu`} aria-labelledby={`${base}-trigger`} className={k('list')} hidden={!open} onKeyDown={(event) => applyKey(event, m.listKey(event.key))}>
        {items.map((item, index) => (
          <li key={item.id} role="none">
            <button
              ref={(el) => {
                refs.current[index] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-disabled={item.disabled ? 'true' : undefined}
              className={k('item')}
              onClick={() => m.choose(index)}
            >
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
