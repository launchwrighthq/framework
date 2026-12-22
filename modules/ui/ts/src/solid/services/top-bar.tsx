/** @jsxImportSource solid-js */
import { children as resolve, createEffect, createSignal, type JSX, onCleanup, Show } from 'solid-js';
import { pageScroller, watchPassed } from '../../services/page-scroll.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/top-bar.css';

export interface TopBarProps {
  /** The title of the screen. Pass a heading element, such as `h1`, when the page has no other one. */
  title?: JSX.Element;
  /** The start of the row, such as a back button or the brand. */
  start?: JSX.Element;
  /** The end of the row, such as icon buttons. */
  end?: JSX.Element;
  /** A second row under the title, such as a search field or tabs. */
  children?: JSX.Element;
  /** Default `start`. */
  align?: 'start' | 'center' | undefined;
  /** `clear` shows the page through the bar until the page scrolls. Default `solid`. */
  ground?: 'solid' | 'clear' | undefined;
  /** `sticky` stays at the top while the page scrolls. Default `sticky`. */
  placement?: 'sticky' | 'static' | undefined;
  class?: string | undefined;
}

/** The bar at the top of a screen, clear of the safe area. `data-scrolled` says that the page moved under it. */
export function TopBar(props: TopBarProps): JSX.Element {
  const k = useKitClass('top-bar');
  let root: HTMLElement | undefined;
  const [scrolled, setScrolled] = createSignal(false);
  createEffect(() => {
    if (props.placement !== 'static' && root) onCleanup(watchPassed(pageScroller(root), 0, setScrolled));
    else setScrolled(false);
  });
  const start = resolve(() => props.start);
  const title = resolve(() => props.title);
  const end = resolve(() => props.end);
  const below = resolve(() => props.children);
  return (
    <header ref={root} class={cx(k('root', props.placement ?? 'sticky', props.align === 'center' && 'center', props.ground === 'clear' && 'clear'), props.class)} data-scrolled={scrolled() ? '' : undefined}>
      <div class={k('row')}>
        <Show when={start() != null}>
          <div class={k('start')}>{start()}</div>
        </Show>
        <Show when={title() != null}>
          <div class={k('title')}>{title()}</div>
        </Show>
        <Show when={end() != null}>
          <div class={k('end')}>{end()}</div>
        </Show>
      </div>
      <Show when={below() != null}>
        <div class={k('below')}>{below()}</div>
      </Show>
    </header>
  );
}
