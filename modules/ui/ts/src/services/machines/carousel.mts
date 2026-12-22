// The state machine of the carousel: the slide on screen, the autoplay clock and its holds. The
// track scrolls natively, so a scroll moves the index and a call moves the track.
import { prefersNoMotion } from '../motion.mts';
import { KitMachine } from './machine.mts';

/** Why the autoplay clock stands still. */
export type CarouselHold = 'pointer' | 'focus' | 'drag' | 'hidden' | 'offscreen';

/** The holds that also stop an autoplay that the reader started. */
const HARD_HOLDS: readonly CarouselHold[] = ['drag', 'hidden', 'offscreen'];
/** Fractional widths make an exact place differ by less than this part of a slide. */
const PLACE_TOLERANCE = 0.02;

export interface CarouselMachineProps {
  count: number;
  /** The slide when the parent owns it. */
  index?: number | undefined;
  defaultIndex?: number | undefined;
  /** The time of one slide in milliseconds. Without it the carousel does not turn by itself. */
  autoplayMs?: number | undefined;
  onChange?: ((index: number) => void) | undefined;
}

export interface CarouselState {
  index: number;
  /** The autoplay is on. The pause button and reduced motion turn it off. */
  playing: boolean;
  /** The clock stands still for a hold. */
  held: boolean;
}

export type ShowSlide = (index: number, motion: 'follow' | 'instant') => void;

export class CarouselMachine extends KitMachine<CarouselState> {
  private readonly holds = new Set<CarouselHold>();
  private show: ShowSlide | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private startedAt = 0;
  private left = 0;
  /** The slide that a call scrolls to. The slides on the way there are no change. */
  private target: number | undefined;
  /** The reader pressed play, so the pointer and the focus on the controls do not hold the clock. */
  private asked = false;

  constructor(
    private readonly props: () => CarouselMachineProps,
    private readonly now: () => number = Date.now,
  ) {
    const p = props();
    super({ index: p.index ?? p.defaultIndex ?? 0, playing: p.autoplayMs !== undefined, held: false });
  }

  /** Takes the scroll call of the mounted track and starts the clock. */
  start(show: ShowSlide): void {
    this.show = show;
    if (this.state().playing && !this.asked && prefersNoMotion()) this.set({ playing: false });
    show(this.state().index, 'instant');
    this.restart();
  }

  stop(): void {
    this.show = undefined;
    this.freeze();
    this.holds.clear();
  }

  /** Moves to `index` and wraps at both ends. */
  readonly go = (index: number): void => {
    const { count } = this.props();
    if (count < 1) return;
    const next = ((index % count) + count) % count;
    this.move(next);
    this.take(next);
  };

  readonly step = (by: 1 | -1): void => this.go(this.state().index + by);

  /** The play and pause button. */
  readonly toggle = (): void => {
    this.asked = !this.state().playing;
    this.set({ playing: this.asked });
    this.restart();
  };

  /** Follows the index, the count and the time of the parent. It calls no `onChange`. */
  sync(): void {
    const { count, index } = this.props();
    const next = Math.min(index ?? this.state().index, Math.max(0, count - 1));
    if (next !== this.state().index) {
      this.set({ index: next });
      this.move(next);
    }
    this.restart();
  }

  /** Puts the slide back in its place after a change of the track width. */
  readonly align = (): void => this.show?.(this.state().index, 'instant');

  /** Reads the place of the track, in slides from the start. */
  scrolled(place: number): void {
    if (this.target !== undefined) {
      if (Math.abs(place - this.target) < PLACE_TOLERANCE) this.target = undefined;
      return;
    }
    this.take(Math.min(Math.max(Math.round(place), 0), Math.max(0, this.props().count - 1)));
  }

  /** The reader takes the track or the track rests, so the scroll of a call ends here. */
  readonly free = (): void => void (this.target = undefined);

  hold(reason: CarouselHold): void {
    this.holds.add(reason);
    this.follow();
  }

  release(reason: CarouselHold): void {
    if (this.holds.delete(reason)) this.follow();
  }

  /** Starts the time of the current slide again. */
  private restart(): void {
    this.freeze();
    this.left = this.props().autoplayMs ?? 0;
    this.follow();
  }

  private move(index: number): void {
    this.target = index;
    this.show?.(index, 'follow');
  }

  private take(index: number): void {
    if (index === this.state().index) return;
    this.set({ index });
    this.restart();
    this.props().onChange?.(index);
  }

  /** Runs or stops the clock, and keeps the time that is left. */
  private follow(): void {
    const held = [...this.holds].some((reason) => !this.asked || HARD_HOLDS.includes(reason));
    if (held !== this.state().held) this.set({ held });
    const { count, autoplayMs } = this.props();
    const runs = this.show !== undefined && this.state().playing && !held && count > 1 && autoplayMs !== undefined;
    if (!runs) this.freeze();
    else if (this.timer === undefined) {
      this.startedAt = this.now();
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.step(1);
      }, this.left);
    }
  }

  private freeze(): void {
    if (this.timer === undefined) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.left = Math.max(0, this.left - (this.now() - this.startedAt));
  }
}
