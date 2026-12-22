/** @jsxImportSource solid-js */
import ChevronLeft from 'lucide-solid/icons/chevron-left';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { createEffect, createSignal, For, on, onCleanup, onMount, type JSX } from 'solid-js';
import type { TabsMachine } from '../../services/machines/tabs.mts';
import { overflowSide, revealSelected, scrollTabs, type TabOverflow, watchOverflow } from '../../services/tab-scroll.mts';
import { cx, useKitClass } from './context.tsx';
import { Count } from './count.tsx';
import '../../services/kit-css/tabs.css';

export interface TabStripProps {
  machine: TabsMachine;
  items: ReadonlyArray<{ id: string; label: JSX.Element; disabled?: boolean; count?: number | null | undefined }>;
  selected: string;
  /** The name of the tab list for assistive technology. */
  label: string;
  /** The id prefix that ties each tab to its panel: `<base>-tab-<id>` and `<base>-panel-<id>`. */
  base: string;
  variant?: 'line' | 'pills' | 'vertical' | undefined;
  /** The panels, when they stand in the root of the tabs. */
  children?: JSX.Element;
  class?: string | undefined;
}

/** The tab list of `Tabs` and `CodePanel`, with its edge fades and scroll buttons. */
export function TabStrip(props: TabStripProps): JSX.Element {
  const k = useKitClass('tabs');
  let list: HTMLDivElement | undefined;
  const [overflow, setOverflow] = createSignal<TabOverflow | null>(null);

  onMount(() => {
    const el = list;
    if (el) onCleanup(watchOverflow(el, setOverflow, () => revealSelected(el)));
  });
  createEffect(
    on([() => props.selected, () => props.items.length], () => {
      if (!list) return;
      revealSelected(list);
      setOverflow(overflowSide(list));
    }),
  );

  const onKeyDown = (event: KeyboardEvent) => {
    const next = props.machine.key(event.key);
    if (next === null) return;
    event.preventDefault();
    (list?.children[next] as HTMLElement | undefined)?.focus();
  };

  return (
    <div class={cx(k('root', props.variant !== 'line' && props.variant), props.class)} data-overflow={overflow() ?? undefined}>
      <div ref={list} role="tablist" aria-label={props.label} aria-orientation={props.variant === 'vertical' ? 'vertical' : undefined} class={k('list')} onKeyDown={onKeyDown}>
        <For each={props.items}>
          {(item) => (
            <button
              type="button"
              role="tab"
              id={`${props.base}-tab-${item.id}`}
              aria-selected={props.selected === item.id ? 'true' : 'false'}
              aria-controls={`${props.base}-panel-${item.id}`}
              tabIndex={props.selected === item.id ? 0 : -1}
              disabled={item.disabled}
              class={k('tab')}
              onClick={() => props.machine.select(item.id)}
            >
              {item.label}
              {typeof item.count === 'number' ? ' ' : null}
              <Count value={item.count} />
            </button>
          )}
        </For>
      </div>
      <For each={['start', 'end'] as const}>
        {(side) => (
          <button type="button" class={k('scroll')} data-side={side} aria-hidden="true" tabIndex={-1} onClick={() => list && scrollTabs(list, side)}>
            {side === 'start' ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
          </button>
        )}
      </For>
      {props.children}
    </div>
  );
}
