/** @jsxImportSource react */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { rovingIndex } from '../../services/keys.mts';
import { cx, useKitClass } from './context.tsx';

export interface TabItem {
  id: string;
  label: ReactNode;
  /** The panel content. Only the selected panel renders it. */
  content: () => ReactNode;
  disabled?: boolean;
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
 * Only the selected tab is in the Tab order (roving `tabindex`).
 */
export function Tabs({ items, label, value, defaultValue, onChange, className }: TabsProps): ReactNode {
  const k = useKitClass('tabs');
  const base = useId();
  const [own, setOwn] = useState(defaultValue ?? items.find((item) => !item.disabled)?.id ?? '');
  const selected = value ?? own;
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  const select = (id: string) => {
    setOwn(id);
    onChange?.(id);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = items.findIndex((item) => item.id === selected);
    const next = rovingIndex(event.key, current, items.length, (i) => items[i]?.disabled === true);
    const item = next === null ? undefined : items[next];
    if (next === null || item === undefined) return;
    event.preventDefault();
    select(item.id);
    tabs.current[next]?.focus();
  };

  return (
    <div className={cx(k('root'), className)}>
      <div role="tablist" aria-label={label} className={k('list')} onKeyDown={onKeyDown}>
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
            onClick={() => select(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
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
 * the focus to the trigger, Tab closes.
 */
export function Menu({ label, items, className }: MenuProps): ReactNode {
  const k = useKitClass('menu');
  const base = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const disabled = (i: number) => items[i]?.disabled === true;
  const openAt = (key: 'Home' | 'End') => {
    setActive(rovingIndex(key, -1, items.length, disabled) ?? -1);
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    setActive(-1);
    if (refocus) trigger.current?.focus();
  };
  const choose = (index: number) => {
    const item = items[index];
    if (item === undefined || item.disabled) return;
    close(true);
    item.onSelect();
  };

  useEffect(() => {
    if (open) refs.current[active]?.focus();
  }, [open, active]);
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) {
        setOpen(false);
        setActive(-1);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openAt('Home');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openAt('End');
    }
  };
  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(active);
    } else {
      const next = rovingIndex(event.key, active, items.length, disabled, 'vertical');
      if (next === null) return;
      event.preventDefault();
      setActive(next);
    }
  };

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
        onClick={() => (open ? close(false) : openAt('Home'))}
        onKeyDown={onTriggerKeyDown}
      >
        {label}
      </button>
      <ul role="menu" id={`${base}-menu`} aria-labelledby={`${base}-trigger`} className={k('list')} hidden={!open} onKeyDown={onListKeyDown}>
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
              onClick={() => choose(index)}
            >
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
