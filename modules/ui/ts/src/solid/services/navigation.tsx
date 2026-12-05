/** @jsxImportSource solid-js */
import { createEffect, createSignal, createUniqueId, For, onCleanup, type JSX } from 'solid-js';
import { rovingIndex } from '../../services/keys.mts';
import { cx, useKitClass } from './context.tsx';

export interface TabItem {
  id: string;
  label: JSX.Element;
  /** The panel content. Only the selected panel renders it. */
  content: () => JSX.Element;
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
  class?: string;
}

/**
 * Tabs with automatic activation: the arrow keys, Home and End move the focus and select the tab.
 * Only the selected tab is in the Tab order (roving `tabindex`).
 */
export function Tabs(props: TabsProps): JSX.Element {
  const k = useKitClass('tabs');
  const base = createUniqueId();
  const firstEnabled = () => props.items.find((item) => !item.disabled)?.id ?? '';
  const [own, setOwn] = createSignal(props.defaultValue ?? firstEnabled());
  const selected = () => props.value ?? own();
  const tabs: HTMLButtonElement[] = [];

  const select = (id: string) => {
    setOwn(id);
    props.onChange?.(id);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const current = props.items.findIndex((item) => item.id === selected());
    const next = rovingIndex(event.key, current, props.items.length, (i) => props.items[i]?.disabled === true);
    const item = next === null ? undefined : props.items[next];
    if (next === null || item === undefined) return;
    event.preventDefault();
    select(item.id);
    tabs[next]?.focus();
  };

  return (
    <div class={cx(k('root'), props.class)}>
      <div role="tablist" aria-label={props.label} class={k('list')} onKeyDown={onKeyDown}>
        <For each={props.items}>
          {(item, index) => (
            <button
              ref={(el) => (tabs[index()] = el)}
              type="button"
              role="tab"
              id={`${base}-tab-${item.id}`}
              aria-selected={selected() === item.id ? 'true' : 'false'}
              aria-controls={`${base}-panel-${item.id}`}
              tabIndex={selected() === item.id ? 0 : -1}
              disabled={item.disabled}
              class={k('tab')}
              onClick={() => select(item.id)}
            >
              {item.label}
            </button>
          )}
        </For>
      </div>
      <For each={props.items}>
        {(item) => (
          <div
            role="tabpanel"
            id={`${base}-panel-${item.id}`}
            aria-labelledby={`${base}-tab-${item.id}`}
            tabIndex={0}
            hidden={selected() !== item.id}
            class={k('panel')}
          >
            {selected() === item.id ? item.content() : null}
          </div>
        )}
      </For>
    </div>
  );
}

export interface MenuItem {
  id: string;
  label: JSX.Element;
  onSelect: () => void;
  disabled?: boolean;
}

export interface MenuProps {
  /** The trigger button's content. */
  label: JSX.Element;
  items: MenuItem[];
  class?: string;
}

/**
 * A menu button. Enter, Space and ArrowDown open the menu on the first item, ArrowUp on the last.
 * In the menu the arrow keys, Home and End move, Enter and Space choose, Escape closes and returns
 * the focus to the trigger, Tab closes.
 */
export function Menu(props: MenuProps): JSX.Element {
  const k = useKitClass('menu');
  const base = createUniqueId();
  const [open, setOpen] = createSignal(false);
  const [active, setActive] = createSignal(-1);
  const items: HTMLButtonElement[] = [];
  let root: HTMLDivElement | undefined;
  let trigger: HTMLButtonElement | undefined;

  const disabled = (i: number) => props.items[i]?.disabled === true;
  const openAt = (key: 'Home' | 'End') => {
    setActive(rovingIndex(key, -1, props.items.length, disabled) ?? -1);
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    setActive(-1);
    if (refocus) trigger?.focus();
  };
  const choose = (index: number) => {
    const item = props.items[index];
    if (item === undefined || item.disabled) return;
    close(true);
    item.onSelect();
  };

  createEffect(() => {
    if (open()) items[active()]?.focus();
  });
  createEffect(() => {
    if (!open()) return;
    const onPointerDown = (event: PointerEvent) => {
      if (root && event.target instanceof Node && !root.contains(event.target)) close(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    onCleanup(() => document.removeEventListener('pointerdown', onPointerDown));
  });

  const onTriggerKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openAt('Home');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openAt('End');
    }
  };
  const onListKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(active());
    } else {
      const next = rovingIndex(event.key, active(), props.items.length, disabled, 'vertical');
      if (next === null) return;
      event.preventDefault();
      setActive(next);
    }
  };

  return (
    <div ref={root} class={cx(k('root'), props.class)}>
      <button
        ref={trigger}
        type="button"
        id={`${base}-trigger`}
        class={k('trigger')}
        aria-haspopup="menu"
        aria-expanded={open() ? 'true' : 'false'}
        aria-controls={`${base}-menu`}
        onClick={() => (open() ? close(false) : openAt('Home'))}
        onKeyDown={onTriggerKeyDown}
      >
        {props.label}
      </button>
      <ul role="menu" id={`${base}-menu`} aria-labelledby={`${base}-trigger`} class={k('list')} hidden={!open()} onKeyDown={onListKeyDown}>
        <For each={props.items}>
          {(item, index) => (
            <li role="none">
              <button
                ref={(el) => (items[index()] = el)}
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-disabled={item.disabled ? 'true' : undefined}
                class={k('item')}
                onClick={() => choose(index())}
              >
                {item.label}
              </button>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}
