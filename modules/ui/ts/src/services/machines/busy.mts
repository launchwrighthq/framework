// The state machine of a busy button. A fast request never flashes the spinner, and a spinner
// that shows never blinks.
import { KitMachine } from './machine.mts';

/** The time a request runs before the spinner shows, in milliseconds. */
export const BUSY_GRACE_MS = 200;

/** The least time a spinner stays, in milliseconds. */
export const BUSY_MIN_MS = 400;

export class BusyMachine extends KitMachine<{ shown: boolean }> {
  private active = false;
  /** True while the least time of a shown spinner runs. */
  private held = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    super({ shown: false });
  }

  /** Takes the busy flag of the owner. */
  update(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (this.held) return;
    if (!active) {
      this.clear();
      if (this.state().shown) this.set({ shown: false });
      return;
    }
    if (!this.state().shown) this.timer = setTimeout(() => this.show(), BUSY_GRACE_MS);
  }

  /** Stops the timer, for the unmount of the button. */
  stop(): void {
    this.clear();
    this.active = false;
    this.held = false;
  }

  private show(): void {
    this.held = true;
    this.set({ shown: true });
    this.timer = setTimeout(() => {
      this.held = false;
      this.timer = undefined;
      if (!this.active) this.set({ shown: false });
    }, BUSY_MIN_MS);
  }

  private clear(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
