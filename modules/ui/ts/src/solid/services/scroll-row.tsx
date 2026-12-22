/** @jsxImportSource solid-js */
import ChevronLeft from 'lucide-solid/icons/chevron-left';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { children as resolve, createSignal, type JSX, onCleanup, onMount, Show } from 'solid-js';
import { bindRow, pageRow } from '../../services/scroll-row.mts';
import type { TabOverflow } from '../../services/tab-scroll.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import '../../services/kit-css/scroll-row.css';

export interface ScrollRowProps {
  /** The name of the row for assistive technology. */
  label: string;
  /** The items. Each one is a direct child and keeps its own width. */
  children?: JSX.Element;
  /** The title over the row. Pass a heading element when the page needs one. */
  title?: JSX.Element;
  /** A link or a button before the pager, such as "View all". */
  action?: JSX.Element;
  /** The point where an item comes to rest. `center` always rests on an item. Default `start`. */
  snap?: 'start' | 'center' | 'none' | undefined;
  /** The space between two items, in pixels. Default 12. */
  gap?: number | undefined;
  /** The two page buttons, for a pointer that hovers. Default `auto`. */
  pager?: 'auto' | 'none' | undefined;
  class?: string | undefined;
}

/** One row of items that scrolls sideways: by finger, by mouse drag, by key and by page button. */
export function ScrollRow(props: ScrollRowProps): JSX.Element {
  const k = useKitClass('scroll-row');
  const text = useKitText();
  let track: HTMLDivElement | undefined;
  const [overflow, setOverflow] = createSignal<TabOverflow | null>(null);
  onMount(() => {
    if (track) onCleanup(bindRow(track, setOverflow));
  });
  const title = resolve(() => props.title);
  const action = resolve(() => props.action);
  const page = (side: 'start' | 'end'): JSX.Element => (
    <button type="button" class={k('page')} aria-label={side === 'start' ? text.previous : text.next} disabled={overflow() !== side && overflow() !== 'both'} onClick={() => track && pageRow(track, side)}>
      {side === 'start' ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
    </button>
  );
  return (
    <div class={cx(k('root', props.snap !== 'none' && (props.snap ?? 'start')), props.class)} data-overflow={overflow() ?? undefined}>
      <Show when={title() != null || action() != null || props.pager !== 'none'}>
        <div class={k('head')}>
          <Show when={title() != null}>
            <div class={k('title')}>{title()}</div>
          </Show>
          {action()}
          <Show when={props.pager !== 'none'}>
            <div class={k('pager')}>
              {page('start')}
              {page('end')}
            </div>
          </Show>
        </div>
      </Show>
      <div ref={track} role="group" aria-label={props.label} tabIndex={0} class={k('track')} style={props.gap === undefined ? undefined : { gap: `${props.gap}px` }}>
        {props.children}
      </div>
    </div>
  );
}
