// The state machine of the app loader. A short wait shows no loader, a loader that shows does not
// blink, and no wait holds it forever.
import { KitMachine } from './machine.mts';

/** The time a wait runs before the loader shows, in milliseconds. */
export const LOADER_DELAY_MS = 400;

/** The least time a loader stays, in milliseconds. */
export const LOADER_MIN_SEEN_MS = 450;

/** The longest time that one wait holds the loader, in milliseconds. */
export const LOADER_CEILING_MS = 60_000;

/** The time of the fade at the end, in milliseconds. */
export const LOADER_LEAVE_MS = 200;

/** The ceiling counts in slices, so a page that the host suspends adds one slice at most. */
const SLICE_MS = 1000;

export type LoaderPhase = 'hidden' | 'shown' | 'leaving';

export interface AppLoaderMachineProps {
  waiting: boolean;
  delayMs?: number | undefined;
  minSeenMs?: number | undefined;
  ceilingMs?: number | undefined;
  onCeiling?: (() => void) | undefined;
}

type Timer = ReturnType<typeof setTimeout>;

export class AppLoaderMachine extends KitMachine<{ phase: LoaderPhase }> {
  private active = false;
  private shownAt: number | undefined;
  /** The time that the page was visible during this wait. */
  private counted = 0;
  /** The timer to the next phase. */
  private next: Timer | undefined;
  private ceiling: Timer | undefined;

  constructor(
    private readonly props: () => AppLoaderMachineProps,
    /** The clock in milliseconds. */
    private readonly clock: () => number = Date.now,
  ) {
    super({ phase: props().waiting && (props().delayMs ?? LOADER_DELAY_MS) <= 0 ? 'shown' : 'hidden' });
  }

  /** Takes the wait of the owner. */
  update(waiting: boolean): void {
    if (waiting === this.active) return;
    this.active = waiting;
    clearTimeout(this.next);
    clearTimeout(this.ceiling);
    if (waiting) this.begin();
    else this.end();
  }

  /** Stops the timers, for the unmount of the loader. */
  stop(): void {
    clearTimeout(this.next);
    clearTimeout(this.ceiling);
    this.active = false;
  }

  private begin(): void {
    this.counted = 0;
    this.count();
    if (this.state().phase !== 'hidden') {
      this.show();
      return;
    }
    const delay = this.props().delayMs ?? LOADER_DELAY_MS;
    if (delay <= 0) this.show();
    // A timer with an endless delay fires at once, so an endless delay sets none.
    else if (Number.isFinite(delay)) this.next = setTimeout(() => this.show(), delay);
  }

  private end(): void {
    if (this.state().phase !== 'shown') {
      if (this.state().phase === 'leaving') this.leave();
      return;
    }
    const seen = this.clock() - (this.shownAt ?? this.clock());
    const rest = (this.props().minSeenMs ?? LOADER_MIN_SEEN_MS) - seen;
    if (rest <= 0) this.leave();
    else this.next = setTimeout(() => this.leave(), rest);
  }

  private show(): void {
    this.shownAt ??= this.clock();
    if (this.state().phase !== 'shown') this.set({ phase: 'shown' });
  }

  private leave(): void {
    this.shownAt = undefined;
    if (this.state().phase !== 'leaving') this.set({ phase: 'leaving' });
    this.next = setTimeout(() => this.set({ phase: 'hidden' }), LOADER_LEAVE_MS);
  }

  private count(): void {
    const left = (this.props().ceilingMs ?? LOADER_CEILING_MS) - this.counted;
    if (!Number.isFinite(left)) return;
    if (left <= 0) {
      this.expire();
      return;
    }
    const slice = Math.min(SLICE_MS, left);
    this.ceiling = setTimeout(() => {
      if (document.visibilityState !== 'hidden') this.counted += slice;
      this.count();
    }, slice);
  }

  /** Takes the loader off a wait that does not end. The same wait does not show it again. */
  private expire(): void {
    clearTimeout(this.next);
    if (this.state().phase === 'shown') this.leave();
    this.props().onCeiling?.();
  }
}
