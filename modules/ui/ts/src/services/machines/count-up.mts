// The state machine of the count-up: the number on screen travels to the next value.
import { KitMachine } from './machine.mts';

/** Long enough to read as movement, short enough to end before the next live update. */
export const COUNT_MS = 400;
/** The opening count from 0. */
export const OPENING_COUNT_MS = 900;

/** True when the reader asks for reduced motion, and where no browser can answer. */
function prefersNoMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Slows down toward the end, so the last digits settle. */
const ease = (t: number): number => 1 - (1 - t) * (1 - t);

/** The count of decimals of `value`, so 12.5 travels in steps of 0.1. */
function decimalsOf(value: number): number {
  return /^-?\d+\.(\d+)$/.exec(String(value))?.[1]?.length ?? 0;
}

/** Counts up and down alike. Under reduced motion each new value shows at once. */
export class CountUpMachine extends KitMachine<{ shown: number }> {
  private opening: boolean;
  private frame: number | undefined;

  constructor(value: number, options: { fromZero: boolean }) {
    super({ shown: value });
    this.opening = options.fromZero;
  }

  /** Puts 0 on screen before the opening count. Call it before the first paint. */
  readonly open = (): void => {
    if (this.opening && !prefersNoMotion()) this.set({ shown: 0 });
  };

  /** Travels from the number on screen to `value`. */
  readonly to = (value: number): void => {
    this.stop();
    const from = this.state().shown;
    if (from === value || !Number.isFinite(value) || prefersNoMotion()) {
      this.land(value);
      return;
    }
    const duration = this.opening ? OPENING_COUNT_MS : COUNT_MS;
    const decimals = decimalsOf(value);
    let startedAt: number | undefined;
    const step = (now: number): void => {
      startedAt ??= now;
      const t = Math.min(1, (now - startedAt) / duration);
      if (t === 1) {
        this.land(value);
        return;
      }
      this.set({ shown: Number((from + (value - from) * ease(t)).toFixed(decimals)) });
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  };

  readonly stop = (): void => {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  };

  private land(value: number): void {
    this.opening = false;
    if (this.state().shown !== value) this.set({ shown: value });
  }
}
