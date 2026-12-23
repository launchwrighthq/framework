// The state machine of the countdown: the whole seconds that are left.
import { KitMachine } from './machine.mts';

export interface CountdownMachineProps {
  /** The end in milliseconds. Null or no number is no countdown. */
  until: number | null;
  /** The clock in milliseconds. */
  clock: () => number;
  /** Called once when the count reaches zero on the page. */
  onEnd?: (() => void) | undefined;
}

/** The milliseconds from `now` to `until`, never below 0. */
function leftOf(until: number | null, now: number): number {
  return until === null || Number.isNaN(until) ? 0 : Math.max(0, until - now);
}

export class CountdownMachine extends KitMachine<{ seconds: number }> {
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** `now` is the time of the first render, so the server and the hydration write the same figures. */
  constructor(
    private readonly props: () => CountdownMachineProps,
    now: number,
  ) {
    super({ seconds: Math.ceil(leftOf(props().until, now) / 1000) });
  }

  /** Counts to `until` of the latest props. */
  readonly run = (): void => {
    this.stop();
    this.read();
  };

  readonly stop = (): void => {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  };

  /** Each timer ends on the next whole second of the time left, so no second shows twice and none is skipped. */
  private read(): void {
    const { until, clock, onEnd } = this.props();
    const left = leftOf(until, clock());
    const seconds = Math.ceil(left / 1000);
    if (seconds !== this.state().seconds) this.set({ seconds });
    if (seconds === 0) {
      if (this.timer !== undefined) onEnd?.();
      this.timer = undefined;
      return;
    }
    this.timer = setTimeout(() => this.read(), left % 1000 || 1000);
  }
}
