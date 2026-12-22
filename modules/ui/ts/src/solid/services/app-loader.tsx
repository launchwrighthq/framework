/** @jsxImportSource solid-js */
import { createEffect, type JSX, onCleanup, Show } from 'solid-js';
import { AppLoaderMachine } from '../../services/machines/app-loader.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import '../../services/kit-css/app-loader.css';

export interface AppLoaderProps {
  /** True while the app waits. */
  waiting: boolean;
  /** The wait before the loader shows, in milliseconds. Default 400. 0 shows it at once, also in the server render. */
  delayMs?: number | undefined;
  /** The least time a loader that shows stays, in milliseconds. Default 450. */
  minSeenMs?: number | undefined;
  /** The longest time that one wait holds the loader, in milliseconds. A hidden page does not count. Default 60 000. */
  ceilingMs?: number | undefined;
  /** Called when a wait reaches the ceiling, for a report or an error screen. */
  onCeiling?: (() => void) | undefined;
  /** `page` is the centre of the window (default). `box` is the centre of the nearest positioned parent. */
  place?: 'page' | 'box' | undefined;
  /** Hides the page under the loader, for the first open of an app. */
  cover?: boolean | undefined;
  /** The text for assistive technology. Default `loading` of the kit text. */
  label?: string | undefined;
  /** The brand mark in place of the ring. */
  mark?: JSX.Element;
  /** Under the mark, such as a status line. */
  children?: JSX.Element;
  class?: string | undefined;
}

/** The one loader of an app. Mount it once and pass every wait to `waiting`. */
export function AppLoader(props: AppLoaderProps): JSX.Element {
  const k = useKitClass('app-loader');
  const words = useKitText();
  const m = new AppLoaderMachine(() => props);
  const state = bindKitMachine(m);
  createEffect(() => m.update(props.waiting));
  onCleanup(() => m.stop());
  // The live region stays in the page, so a screen reader announces the text that comes into it.
  return (
    <div role="status" class={cx(k('root', props.place === 'box' && 'box', props.cover && 'cover'), props.class)} data-phase={state().phase}>
      <Show when={state().phase !== 'hidden'}>
        <div class={k('mark')}>
          <Show when={props.mark} fallback={<span class={k('ring')} aria-hidden="true" />}>
            {(mark) => mark()}
          </Show>
          <span class={k('label')}>{props.label ?? words.loading}</span>
          {props.children}
        </div>
      </Show>
    </div>
  );
}
