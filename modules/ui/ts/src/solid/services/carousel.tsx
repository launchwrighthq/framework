/** @jsxImportSource solid-js */
import ChevronLeft from 'lucide-solid/icons/chevron-left';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import Pause from 'lucide-solid/icons/pause';
import Play from 'lucide-solid/icons/play';
import { createEffect, Index, type JSX, on, onCleanup, onMount, Show } from 'solid-js';
import { bindCarousel, keyStep } from '../../services/carousel-track.mts';
import { CarouselMachine } from '../../services/machines/carousel.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import { PageIndicator } from './page-indicator.tsx';
import '../../services/kit-css/carousel.css';

export interface CarouselProps {
  /** The name of the carousel for assistive technology. */
  label: string;
  count: number;
  /** Draws the slide `index`. Every slide is in the page, so the box has its height from the server on. */
  renderSlide: (index: number) => JSX.Element;
  /** The slide on screen when the parent owns it, from 0. */
  index?: number | undefined;
  defaultIndex?: number | undefined;
  onChange?: ((index: number) => void) | undefined;
  /** The time of one slide in milliseconds. Without it the slides turn only by hand. */
  autoplayMs?: number | undefined;
  /** Default `dots`. */
  indicator?: 'dots' | 'bars' | 'none' | undefined;
  /** The previous and the next button, for a pointer that hovers. Default true. */
  arrows?: boolean | undefined;
  /** `art` draws the controls over the slides, `ground` under them. Default `art`. */
  tone?: 'art' | 'ground' | undefined;
  /** The name of one slide. Default "2 of 5". */
  slideLabel?: ((index: number) => string) | undefined;
  class?: string | undefined;
}

/**
 * One slide at a time: by finger, mouse drag, arrow key, button and time. The time stands still under
 * the pointer, on the keyboard focus, on a hidden page and off the screen. Reduced motion starts it paused.
 */
export function Carousel(props: CarouselProps): JSX.Element {
  const k = useKitClass('carousel');
  const text = useKitText();
  let root: HTMLElement | undefined;
  let track: HTMLDivElement | undefined;
  const m = new CarouselMachine(() => props);
  const state = bindKitMachine(m);
  onMount(() => {
    if (root && track) onCleanup(bindCarousel(root, track, m));
  });
  createEffect(on([() => props.count, () => props.index, () => props.autoplayMs], () => m.sync(), { defer: true }));

  const look = (): 'dots' | 'bars' | 'none' => props.indicator ?? 'dots';
  const tone = (): 'art' | 'ground' => props.tone ?? 'art';
  const many = (): boolean => props.count > 1;
  const name = (i: number): string => props.slideLabel?.(i) ?? text.placeOf(i + 1, props.count);
  const timer = (): { ms: number; paused: boolean } | undefined =>
    look() === 'bars' && props.autoplayMs !== undefined && state().playing ? { ms: props.autoplayMs, paused: state().held } : undefined;
  const onKeyDown = (event: KeyboardEvent): void => {
    const by = keyStep(event);
    if (by === 0) return;
    event.preventDefault();
    m.step(by);
  };
  const arrow = (side: 'start' | 'end'): JSX.Element => (
    <button type="button" class={k('arrow')} data-side={side} aria-label={side === 'start' ? text.previous : text.next} onClick={() => m.step(side === 'start' ? -1 : 1)}>
      {side === 'start' ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
    </button>
  );
  return (
    <section ref={root} aria-roledescription={text.carousel} aria-label={props.label} class={cx(k('root', tone(), look() === 'bars' && 'bars'), props.class)}>
      <div class={k('stage')}>
        <div ref={track} role="group" aria-label={props.label} class={k('track')} tabIndex={many() ? 0 : undefined} aria-live={state().playing && !state().held ? 'off' : 'polite'} onKeyDown={onKeyDown}>
          <Index each={Array.from({ length: props.count })}>
            {(_, i) => (
              <div role="group" aria-roledescription={text.slide} aria-label={name(i)} class={k('slide')} inert={i !== state().index}>
                {props.renderSlide(i)}
              </div>
            )}
          </Index>
        </div>
        <Show when={many() && props.arrows !== false}>
          {arrow('start')}
          {arrow('end')}
        </Show>
      </div>
      <Show when={many() && (look() !== 'none' || props.autoplayMs !== undefined)}>
        <div class={k('controls')}>
          <Show when={props.autoplayMs !== undefined}>
            <button type="button" class={k('play')} aria-label={state().playing ? text.pause : text.play} onClick={m.toggle}>
              <Show when={state().playing} fallback={<Play aria-hidden="true" />}>
                <Pause aria-hidden="true" />
              </Show>
            </button>
          </Show>
          <Show when={look() !== 'none'}>
            <PageIndicator count={props.count} index={state().index} onSelect={m.go} label={props.label} pageLabel={name} look={look() === 'bars' ? 'bars' : 'dots'} tone={tone()} timer={timer()} />
          </Show>
        </div>
      </Show>
    </section>
  );
}
