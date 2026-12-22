/** @jsxImportSource solid-js */
import { createEffect, createMemo, For, type JSX, onCleanup, onMount, Show } from 'solid-js';
import { SwapMachine } from '../../services/machines/swap.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import '../../services/kit-css/content-swap.css';

export interface ContentSwapProps {
  /** Names the content. A new key starts a swap. */
  swapKey: string;
  /** Draws the content of `key`. It still gets the old key while the old content fades out. */
  children: (key: string) => JSX.Element;
  /** False while the content of `swapKey` loads. Default true. */
  ready?: boolean | undefined;
  /** Stands in while the content loads. It gets the height of the old content in pixels, null on the first load. */
  placeholder?: ((heightPx: number | null) => JSX.Element) | undefined;
  class?: string | undefined;
}

/** Swaps its content in place: the box keeps its height until the new content shows, so the page moves once. */
export function ContentSwap(props: ContentSwapProps): JSX.Element {
  const k = useKitClass('content-swap');
  let box: HTMLDivElement | undefined;
  const m = new SwapMachine({ key: props.swapKey, ready: props.ready !== false });
  const state = bindKitMachine(m);
  onMount(() => m.start());
  createEffect(() => m.to({ key: props.swapKey, ready: props.ready !== false }, () => box?.getBoundingClientRect().height ?? 0));
  onCleanup(() => m.stop());
  const holds = createMemo(() => state().phase === 'hold');
  // A list of one key: `For` keeps the content of a key and draws a new key from the start.
  const shown = createMemo(() => [state().shown], undefined, { equals: (a, b) => a[0] === b[0] });
  const minHeight = (): string | undefined => {
    const { held } = state();
    return held === null ? undefined : `${held}px`;
  };
  return (
    <div ref={box} class={cx(k('root'), props.class)} data-swap={state().phase} aria-busy={holds() ? 'true' : undefined} style={{ 'min-height': minHeight() }}>
      <Show when={!holds()} fallback={<div class={k('placeholder')}>{props.placeholder?.(m.state().held)}</div>}>
        <For each={shown()}>{(key) => <div class={k('content')}>{props.children(key)}</div>}</For>
      </Show>
    </div>
  );
}
