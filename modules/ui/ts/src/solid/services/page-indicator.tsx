/** @jsxImportSource solid-js */
import { Index, type JSX, Show } from 'solid-js';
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
  class?: string | undefined;
}

/** The place in a row of pages: one dot or one bar for each page. */
export function PageIndicator(props: PageIndicatorProps): JSX.Element {
  const k = useKitClass('page-indicator');
  const text = useKitText();
  const item = (): string => k('item', props.look === 'bars' ? 'bar' : 'dot');
  const mark = (i: number): JSX.Element => (
    <span class={k('mark', (props.timer ? i < props.index : i === props.index) && 'on')}>
      <Show when={props.timer !== undefined && i === props.index}>
        <span class={k('fill')} style={{ 'animation-duration': `${props.timer?.ms ?? 0}ms`, 'animation-play-state': props.timer?.paused ? 'paused' : 'running' }} />
      </Show>
    </span>
  );
  return (
    <div class={cx(k('root', props.look ?? 'dots', props.tone ?? 'ground'), props.class)} role={props.onSelect ? 'group' : undefined} aria-label={props.onSelect ? props.label : undefined} aria-hidden={props.onSelect ? undefined : 'true'}>
      <Index each={Array.from({ length: props.count })}>
        {(_, i) => (
          <Show when={props.onSelect} fallback={<span class={item()}>{mark(i)}</span>}>
            <button type="button" class={item()} aria-label={props.pageLabel?.(i) ?? text.placeOf(i + 1, props.count)} aria-current={i === props.index ? 'true' : undefined} onClick={() => props.onSelect?.(i)}>
              {mark(i)}
            </button>
          </Show>
        )}
      </Index>
    </div>
  );
}
