// The state machine of the content swap: the old content fades out at its height, a placeholder
// holds that height while the new content loads, and the new content fades in.
import { prefersNoMotion } from '../motion.mts';
import { KitMachine } from './machine.mts';

/** The fade of the old content. The kit CSS reads `--lw-motion-fast`, which has the same default. */
export const SWAP_OUT_MS = 120;
/** The fade of the new content. The kit CSS reads `--lw-motion`, which has the same default. */
export const SWAP_IN_MS = 200;

export type SwapPhase = 'idle' | 'out' | 'hold' | 'in';

export interface SwapState {
  phase: SwapPhase;
  /** The key of the content on screen. */
  shown: string;
  /** The height in pixels that the box keeps, or null when the content sets it. */
  held: number | null;
}

/** The timers run the fades, because no `transitionend` comes when the reader turns motion off. */
export class SwapMachine extends KitMachine<SwapState> {
  private wanted: string;
  private ready: boolean;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(first: { key: string; ready: boolean }) {
    super({ phase: first.ready ? 'idle' : 'hold', shown: first.key, held: null });
    this.wanted = first.key;
    this.ready = first.ready;
  }

  /** Takes the latest key and its readiness. `height` measures the box before the swap. */
  to({ key, ready }: { key: string; ready: boolean }, height: () => number): void {
    this.ready = ready;
    const { phase, shown, held } = this.state();
    if (key === this.wanted) {
      if (ready && phase === 'hold') this.land();
      return;
    }
    this.wanted = key;
    if (phase === 'hold') this.settle();
    else if (key === shown) this.land();
    else {
      this.set({ phase: 'out', held: held ?? height() });
      this.after(SWAP_OUT_MS, () => this.settle());
    }
  }

  /** Ends a fade that an unmount stopped, when the same machine mounts again. */
  start(): void {
    const { phase } = this.state();
    if (phase === 'out') this.settle();
    else if (phase === 'in') this.set({ phase: 'idle' });
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  private settle(): void {
    if (this.ready) this.land();
    else this.set({ phase: 'hold', shown: this.wanted });
  }

  private land(): void {
    this.set({ phase: 'in', shown: this.wanted, held: null });
    this.after(SWAP_IN_MS, () => this.set({ phase: 'idle' }));
  }

  private after(ms: number, next: () => void): void {
    clearTimeout(this.timer);
    if (prefersNoMotion()) next();
    else this.timer = setTimeout(next, ms);
  }
}
