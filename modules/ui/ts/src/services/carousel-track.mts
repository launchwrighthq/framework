// The DOM side of the carousel in both kits: the native scroll of the track, the mouse drag and the
// holds of the autoplay clock.
import { bindDragScroll } from './gestures/drag-scroll.mts';
import type { CarouselMachine } from './machines/carousel.mts';
import { scrollMotion } from './motion.mts';

/** The part of a slide that a drag must travel, its flick included, to turn one slide. */
const TURN_AT = 0.2;
/** The quiet time after which a scroll counts as over, in ms. */
const REST_MS = 150;

const signOf = (track: HTMLElement): 1 | -1 => (getComputedStyle(track).direction === 'rtl' ? -1 : 1);
const placeOf = (track: HTMLElement, left: number): number => (track.clientWidth > 0 ? (left * signOf(track)) / track.clientWidth : 0);

/** The slide where a drag from slide `from` rests, when its release would stop at `place`. */
export function slideAfterDrag(from: number, place: number, count: number): number {
  const way = place - from;
  const turns = Math.abs(way) < TURN_AT ? 0 : Math.sign(way) * Math.max(1, Math.round(Math.abs(way)));
  return Math.min(Math.max(from + turns, 0), count - 1);
}

/** The step of an arrow key on the track itself, 0 for another key and for a key in a slide. */
export function keyStep(event: { key: string; target: EventTarget | null; currentTarget: EventTarget | null }): 1 | -1 | 0 {
  if (event.target !== event.currentTarget || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return 0;
  return (event.key === 'ArrowRight') === (signOf(event.currentTarget as HTMLElement) === 1) ? 1 : -1;
}

function scrollTrack(track: HTMLElement, index: number, behavior: 'smooth' | 'instant'): void {
  const left = index * track.clientWidth * signOf(track);
  if (typeof track.scrollTo === 'function') track.scrollTo({ left, behavior });
  else track.scrollLeft = left;
}

/** Adds each listener and returns the call that removes them all. */
function listen(entries: ReadonlyArray<[EventTarget, string, (event: Event) => void]>): () => void {
  for (const [target, type, listener] of entries) target.addEventListener(type, listener, { passive: true });
  return () => {
    for (const [target, type, listener] of entries) target.removeEventListener(type, listener);
  };
}

/** Holds the clock under the pointer, on the keyboard focus, on a hidden page and off the screen. */
function bindHolds(root: HTMLElement, machine: CarouselMachine): () => void {
  const doc = root.ownerDocument;
  const seen = (): void => (doc.hidden ? machine.hold('hidden') : machine.release('hidden'));
  seen();
  const stop = listen([
    [root, 'pointerenter', () => machine.hold('pointer')],
    [root, 'pointerleave', () => machine.release('pointer')],
    // A tap or a click also leaves the focus on a dot, and must not stop the slides for good.
    [root, 'focusin', (event) => void ((event.target as Element).matches(':focus-visible') && machine.hold('focus'))],
    [root, 'focusout', (event) => void (root.contains((event as FocusEvent).relatedTarget as Node | null) || machine.release('focus'))],
    [doc, 'visibilitychange', seen],
  ]);
  if (typeof IntersectionObserver !== 'function') return stop;
  const observer = new IntersectionObserver((entries) => {
    if (entries.at(-1)?.isIntersecting === false) machine.hold('offscreen');
    else machine.release('offscreen');
  });
  observer.observe(root);
  return () => {
    stop();
    observer.disconnect();
  };
}

/** Ties `track` inside `root` to `machine` for the life of the mount. Returns the stop call. */
export function bindCarousel(root: HTMLElement, track: HTMLElement, machine: CarouselMachine): () => void {
  const win = root.ownerDocument.defaultView ?? window;
  let from = 0;
  let rest: ReturnType<typeof setTimeout> | undefined;
  machine.start((index, motion) => scrollTrack(track, index, motion === 'instant' ? 'instant' : scrollMotion()));
  const press = (event: Event): void => {
    from = machine.state().index;
    machine.free();
    machine.hold('drag');
    // The browser cancels the pointer of a finger when it starts to scroll, so the touch events end that drag.
    const touch = (event as PointerEvent).pointerType === 'touch';
    const ends = touch ? ['touchend', 'touchcancel'] : ['pointerup', 'pointercancel'];
    const over = (): void => {
      for (const type of ends) win.removeEventListener(type, over);
      machine.release('drag');
    };
    for (const type of ends) win.addEventListener(type, over);
  };
  const stops = [
    listen([
      [track, 'pointerdown', press],
      [track, 'wheel', machine.free],
      [
        track,
        'scroll',
        () => {
          machine.scrolled(placeOf(track, track.scrollLeft));
          clearTimeout(rest);
          rest = setTimeout(machine.free, REST_MS);
        },
      ],
    ]),
    bindHolds(root, machine),
    bindDragScroll(track, {
      snapTo: (left) => slideAfterDrag(from, placeOf(track, left), track.children.length) * track.clientWidth * signOf(track),
    }),
  ];
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(machine.align) : undefined;
  sizes?.observe(track);
  return () => {
    for (const stop of stops) stop();
    sizes?.disconnect();
    clearTimeout(rest);
    machine.stop();
  };
}
